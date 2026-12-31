/* eslint-disable no-restricted-syntax, no-await-in-loop -- cards are described
   one at a time on purpose: the VM is small and so is the database pool. */
/**
 * Stored suggestions as the Approvals screens show them. Read only, apart from
 * bringing waiting cards up to date before they are shown. Who sees what is
 * decided here: deciders see everything, anyone else only their own.
 */
import { categoryLabel } from '@/lib/categoryActivity';
import dbClient from '@/lib/dbClient';
import { referencedPriceIds } from '@/lib/outOfStock';
import { isStaffGrade } from '@/lib/roles';
import {
  getCategoryMediaUrl,
  isRemoteImageUrl,
  productThumbnailUrl,
} from '@/pages/lib/mediaUrls';
import { Prisma, Suggestion, SuggestionStatus, UserRole } from '@prisma/client';

import {
  APPROVAL_KINDS,
  type ApprovalAuthor,
  ApprovalAuthorState,
  ApprovalCard,
  ApprovalCounts,
  ApprovalItemList,
  ApprovalKind,
  ApprovalList,
  ApprovalPicture,
  ApprovalPictures,
  ApprovalTab,
  ApprovalValue,
} from './apiTypes';
import { refreshSuggestions } from './engine';
import { APPROVAL } from './handlers/common';
import { withLiveLines } from './liveLines';
import { CREATE_FIELD, isPlaceholder } from './placeholders';
import { getSuggestionHandler } from './registry';
import { sharedReads } from './sharedReads';
import type { SharedReads, SuggestionDescription } from './types';
import { isWaitingRef, waitingImageExists } from './waitingImageFiles';

export const APPROVAL_PAGE_SIZE = 20;
const ITEM_LIMIT = 100;

export const APPROVAL_TABS: ApprovalTab[] = ['waiting', 'outdated', 'history'];
export { APPROVAL_KINDS };

export type ApprovalViewer = {
  userId: string;
  /** Admin or Superuser: sees everything and decides. */
  canDecide: boolean;
};

/** For an actor who passed `requireSuggesterBearerAuth`. */
export const approvalViewer = (actor: {
  userId: string | undefined;
  grade: UserRole | undefined;
}): ApprovalViewer => ({
  userId: actor.userId!,
  canDecide: isStaffGrade(actor.grade),
});

const scopeOf = (viewer: ApprovalViewer): Prisma.SuggestionWhereInput =>
  viewer.canDecide ? {} : { authorId: viewer.userId };

const CLOSED: SuggestionStatus[] = ['OUTDATED', 'FAILED'];

function tabWhere(tab: ApprovalTab): Prisma.SuggestionWhereInput {
  if (tab === 'waiting') {
    return {
      OR: [
        { status: 'APPLYING' },
        { status: 'WAITING', expiresAt: { gt: new Date() } },
      ],
    };
  }
  if (tab === 'outdated') {
    return { status: { in: CLOSED }, dismissedAt: null };
  }
  // REPLACED rows are only the earlier drafts of another card.
  return {
    OR: [
      {
        status: {
          in: ['APPROVED', 'REJECTED', 'WITHDRAWN', 'EXPIRED', 'ALREADY_DONE'],
        },
      },
      { status: { in: CLOSED }, dismissedAt: { not: null } },
    ],
  };
}

/** Waiting oldest first (they expire first), the rest latest first. */
const sortKey = (tab: ApprovalTab) =>
  tab === 'waiting' ? 'createdAt' : 'decidedAt';

export type ApprovalCursor = { kind: ApprovalKind; at: Date; id: string };

/**
 * "<kind>_<time>_<id>": the kind of a page's last group and its first card. In
 * history, which has no groups, the last card.
 */
export function parseApprovalCursor(cursor: string): ApprovalCursor | null {
  const [kind, time, id] = cursor.split('_');
  const at = new Date(Number(time));
  return APPROVAL_KINDS.includes(kind as ApprovalKind) &&
    time &&
    id &&
    !Number.isNaN(at.getTime())
    ? { kind: kind as ApprovalKind, at, id }
    : null;
}

export async function approvalCounts(
  viewer: ApprovalViewer,
): Promise<ApprovalCounts> {
  const scope = scopeOf(viewer);
  const [waiting, outdated] = await Promise.all([
    dbClient.suggestion.count({
      where: { AND: [scope, tabWhere('waiting')] },
    }),
    dbClient.suggestion.count({
      where: { AND: [scope, tabWhere('outdated')] },
    }),
  ]);
  return { waiting, outdated };
}

const authorState = (
  user: { grade: UserRole; deletedAt: Date | null } | undefined,
): ApprovalAuthorState => {
  if (user == null || user.deletedAt != null) return 'deleted';
  if (user.grade === 'HELPER') return 'active';
  return isStaffGrade(user.grade) ? 'admin' : 'demoted';
};

async function authorStates(ids: (string | null)[]) {
  const users = await dbClient.user.findMany({
    // A deleted user's id is null, which Prisma refuses in a list.
    where: { id: { in: ids.filter((id) => id != null) } },
    select: { id: true, grade: true, deletedAt: true },
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  return (id: string | null) => authorState(byId.get(id)); // null: deleted
}

/**
 * Everyone who has a suggestion the viewer may see, except users deleted for
 * good: without an id there is nothing to filter by.
 */
async function approvalAuthors(
  viewer: ApprovalViewer,
): Promise<ApprovalAuthor[]> {
  const rows = await dbClient.suggestion.groupBy({
    by: ['authorId'],
    where: { AND: [scopeOf(viewer), { authorId: { not: null } }] },
    _max: { authorName: true },
  });
  const state = await authorStates(rows.map((row) => row.authorId));
  return rows
    .map((row) => ({
      id: row.authorId,
      // eslint-disable-next-line no-underscore-dangle
      name: row._max.authorName ?? '',
      state: state(row.authorId),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function describe(
  row: Suggestion,
  reads: SharedReads,
): Promise<SuggestionDescription> {
  try {
    const handler = getSuggestionHandler(row.action);
    if (handler) return await handler.describe(row, reads);
  } catch (error) {
    console.warn('[suggestions] could not describe', row.id, error);
  }
  return { itemName: APPROVAL.gone, lines: [] };
}

async function needsConfirm(row: Suggestion): Promise<boolean> {
  try {
    return Boolean(
      await getSuggestionHandler(row.action)?.needsConfirm?.(
        row.oldValue,
        row.newValue,
        row,
      ),
    );
  } catch {
    // The item is gone or not made yet: approving will say so.
    return false;
  }
}

/** Ids of the rows that recorded a live value (an empty one counts). */
async function withLiveValue(rows: Suggestion[]): Promise<Set<string>> {
  const outdated = rows.filter((row) => row.status === 'OUTDATED');
  if (outdated.length === 0) return new Set();
  const without = await dbClient.suggestion.findMany({
    where: {
      id: { in: outdated.map((row) => row.id) },
      liveValue: { equals: Prisma.DbNull },
    },
    select: { id: true },
  });
  const unrecorded = new Set(without.map((row) => row.id));
  return new Set(
    outdated.map((row) => row.id).filter((id) => !unrecorded.has(id)),
  );
}

/** How many waiting cards hang under each card, children of children too. */
async function waitingChildrenCounter(): Promise<(id: string) => number> {
  const rows = await dbClient.suggestion.findMany({
    where: { status: 'WAITING', parents: { some: {} } },
    select: { id: true, parents: { select: { id: true } } },
  });
  const children = new Map<string, string[]>();
  rows.forEach(({ id, parents }) => {
    parents.forEach((parent) => {
      children.set(parent.id, [...(children.get(parent.id) ?? []), id]);
    });
  });
  return (id: string): number => {
    // One card under two parents is counted once.
    const below = new Set<string>();
    const walk = (parent: string) => {
      (children.get(parent) ?? []).forEach((child) => {
        if (below.has(child)) return;
        below.add(child);
        walk(child);
      });
    };
    walk(id);
    return below.size;
  };
}

/** What each card directly depends on, oldest first. */
async function parentsOf(
  rows: Suggestion[],
): Promise<Map<string, Suggestion[]>> {
  const found = await dbClient.suggestion.findMany({
    where: { id: { in: rows.map((row) => row.id) }, parents: { some: {} } },
    select: {
      id: true,
      parents: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
    },
  });
  return new Map(found.map((row) => [row.id, row.parents]));
}

const createsThing = (row: Suggestion): boolean =>
  row.field === CREATE_FIELD && isPlaceholder(row.itemId);

/** The thing a card changes; a new one by its real id once it is made. */
const thingId = (row: Suggestion): string =>
  createsThing(row) ? row.resultId ?? row.itemId : row.itemId;

/**
 * The product each price card's price belongs to, by suggestion id. A new price
 * not made yet says so in its wanted value, a deleted one only in the delete's
 * own snapshot. A new price of no product belongs to the one product whose
 * change uses it; shared by several, it stays on its own.
 */
async function priceOwners(rows: Suggestion[]): Promise<Map<string, string>> {
  const priceRows = rows.filter((row) => row.itemType === 'price');
  const owners = new Map<string, string>();
  if (priceRows.length === 0) return owners;
  const prices = await dbClient.prices.findMany({
    where: { id: { in: priceRows.map(thingId) } },
    select: { id: true, productId: true },
  });
  const live = new Map(prices.map((price) => [price.id, price.productId]));
  priceRows.forEach((row) => {
    const stored = (row.field === 'delete' ? row.oldValue : row.newValue) as {
      productId?: string | null;
    } | null;
    const id = thingId(row);
    const owner = live.has(id) ? live.get(id) : stored?.productId;
    if (owner) owners.set(row.id, owner);
  });

  const unowned = priceRows.filter(
    (row) => createsThing(row) && !owners.has(row.id),
  );
  if (unowned.length === 0) return owners;
  const used = await dbClient.suggestion.findMany({
    where: { id: { in: unowned.map((row) => row.id) } },
    select: {
      id: true,
      children: {
        where: {
          itemType: 'product',
          status: { notIn: ['REPLACED', 'WITHDRAWN'] },
        },
      },
    },
  });
  used.forEach(({ id, children }) => {
    const users = new Set(children.map(thingId));
    if (users.size === 1) owners.set(id, [...users][0]);
  });
  return owners;
}

/** The one thing a card is shown under. */
type Subject = {
  key: string;
  /** Set for a product that exists. */
  productId?: string;
  /** Its creation, while it is or was a new thing. */
  maker?: Suggestion;
};

/**
 * Changes of the same thing share a subject: a product's texts, pictures,
 * stock and prices are all under the product.
 */
async function subjectsOf(rows: Suggestion[]): Promise<Map<string, Subject>> {
  const owners = await priceOwners(rows);
  const things = rows.map((row) => {
    const owner = owners.get(row.id);
    return {
      row,
      type: owner ? 'product' : row.itemType,
      id: owner ?? (createsThing(row) ? row.itemId : thingId(row)),
    };
  });
  // A correction keeps the placeholder, so a replaced draft may have it too.
  const makers = new Map(
    (
      await dbClient.suggestion.findMany({
        where: {
          itemId: { in: things.map(({ id }) => id).filter(isPlaceholder) },
          field: CREATE_FIELD,
          status: { not: 'REPLACED' },
        },
      })
    ).map((maker) => [maker.itemId, maker]),
  );
  return new Map(
    things.map(({ row, type, id }) => {
      const maker =
        createsThing(row) && row.itemId === id ? row : makers.get(id);
      const realId = maker?.resultId ?? id;
      return [
        row.id,
        {
          key: `${type}:${realId}`,
          maker,
          ...(type === 'product' && !isPlaceholder(realId)
            ? { productId: realId }
            : {}),
        },
      ];
    }),
  );
}

function pictureOf(row: Suggestion, stored: string | null | undefined) {
  if (!stored) return null;
  return (
    (row.itemType === 'category'
      ? getCategoryMediaUrl(stored)
      : productThumbnailUrl(stored)) ?? null
  );
}

/** As long as the clean-up keeps a card's waiting pictures. */
const keepsPictures = (row: Suggestion): boolean =>
  row.status === 'WAITING' ||
  row.status === 'APPLYING' ||
  (CLOSED.includes(row.status) && row.dismissedAt == null);

/** `list` as pictures, each compared with `other`. */
function picturesIn(
  row: Suggestion,
  owned: string[],
  list: string[],
  other: string[],
  onlyHere: 'added' | 'removed',
): Promise<ApprovalPicture[]> {
  const common = list.filter((key) => other.includes(key));
  const otherCommon = other.filter((key) => list.includes(key));
  return Promise.all(
    list.map(async (key, index): Promise<ApprovalPicture> => {
      const waiting = isWaitingRef(key);
      let url: string | null = null;
      if (waiting) {
        if (keepsPictures(row) && (await waitingImageExists(key))) {
          url = `/api/approvals/image?ref=${encodeURIComponent(key)}&preview=1`;
        }
      } else if (isRemoteImageUrl(key)) {
        url = key;
      } else if (owned.includes(key)) {
        url = pictureOf(row, key);
      }
      let change: ApprovalPicture['change'] = onlyHere;
      if (common.includes(key)) {
        change =
          common.indexOf(key) === otherCommon.indexOf(key) ? 'kept' : 'moved';
      }
      return {
        key,
        url,
        needsAuth: waiting && url != null,
        change,
        main: index === 0,
      };
    }),
  );
}

async function cardPictures(
  row: Suggestion,
  { before, after, owned }: NonNullable<SuggestionDescription['pictures']>,
  live: string[] | null,
): Promise<ApprovalPictures> {
  return {
    before: await picturesIn(row, owned, before, after, 'removed'),
    after: await picturesIn(row, owned, after, before, 'added'),
    ...(live
      ? { live: await picturesIn(row, owned, live, before, 'added') }
      : {}),
  };
}

export async function approvalCards(
  viewer: ApprovalViewer,
  rows: Suggestion[],
): Promise<ApprovalCard[]> {
  if (rows.length === 0) return [];
  const state = await authorStates(rows.map((row) => row.authorId));
  const recorded = await withLiveValue(rows);
  const waitingChildren = await waitingChildrenCounter();
  const parents = await parentsOf(rows);
  const subjects = await subjectsOf(rows);
  const products = await dbClient.product.findMany({
    where: {
      id: {
        in: [...subjects.values()].flatMap(({ productId }) => productId ?? []),
      },
    },
    select: { id: true, name: true, imgUrls: true },
  });
  const productById = new Map(products.map((p) => [p.id, p]));
  // Several cards may share a new thing or wait for the same one.
  const described = new Map<string, SuggestionDescription>();
  const reads = sharedReads();
  const describeOnce = async (row: Suggestion) => {
    const known = described.get(row.id) ?? (await describe(row, reads));
    described.set(row.id, known);
    return known;
  };
  const groupOf = async (
    row: Suggestion,
    own: SuggestionDescription,
  ): Promise<ApprovalCard['group']> => {
    const { key, productId, maker } = subjects.get(row.id)!;
    const product = productId ? productById.get(productId) : undefined;
    if (product) {
      return {
        key,
        name: categoryLabel(product.name),
        pictureUrl: productThumbnailUrl(product.imgUrls[0] ?? null) ?? null,
      };
    }
    const shown = maker ? await describeOnce(maker) : own;
    return {
      key,
      name: shown.itemName,
      pictureUrl: pictureOf(maker ?? row, shown.pictureUrl),
    };
  };

  const cards: ApprovalCard[] = [];
  for (const row of rows) {
    const description = await describeOnce(row);
    // The same words for the live value: described as the value before.
    // Pictures show theirs as a list of its own instead.
    const live =
      recorded.has(row.id) && !description.pictures
        ? (await describe({ ...row, oldValue: row.liveValue }, reads)).lines
        : null;
    const picture = pictureOf(row, description.pictureUrl);
    const waitsFor: ApprovalCard['waitsFor'] = [];
    for (const parent of parents.get(row.id) ?? []) {
      if (parent.status === 'WAITING' || parent.status === 'APPLYING') {
        waitsFor.push({
          id: parent.id,
          kind: parent.itemType as ApprovalKind,
          name: (await describeOnce(parent)).itemName,
        });
      }
    }
    const waiting = row.status === 'WAITING';
    const isMine = row.authorId === viewer.userId;
    const isDeletion = row.deletesKeys.length > 0;
    const actions = {
      approve: viewer.canDecide && waiting,
      reject: viewer.canDecide && waiting,
      // A deletion has no value to change; an order is redone on its screen.
      correct:
        isMine && waiting && !isDeletion && row.action !== 'category.reorder',
      withdraw: isMine && waiting,
      dismiss:
        viewer.canDecide &&
        CLOSED.includes(row.status) &&
        row.dismissedAt == null,
    };
    cards.push({
      id: row.id,
      status: row.status,
      action: row.action,
      kind: row.itemType as ApprovalKind,
      itemId: row.itemId,
      field: row.field,
      groupId: row.groupId,
      parentIds: (parents.get(row.id) ?? []).map((parent) => parent.id),
      waitsFor,
      itemName: description.itemName,
      pictureUrl: picture,
      group: await groupOf(row, description),
      lines: live ? withLiveLines(description.lines, live) : description.lines,
      ...(description.pictures
        ? {
            pictures: await cardPictures(
              row,
              description.pictures,
              recorded.has(row.id) ? (row.liveValue as string[]) : null,
            ),
          }
        : {}),
      warnings: description.warnings ?? [],
      needsConfirm: waiting && (await needsConfirm(row)),
      isDeletion,
      waitingChildren: waiting ? waitingChildren(row.id) : 0,
      author: {
        id: row.authorId,
        name: row.authorName,
        state: state(row.authorId),
      },
      isMine,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      deciderName: row.deciderName,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      reason: row.reason,
      // A failed row holds raw error text, kept for whoever debugs it.
      failureReason:
        row.status === 'FAILED' ? APPROVAL.halfDone : row.failureReason,
      dismissed: row.dismissedAt != null,
      actions,
      ...(actions.correct
        ? { wantedValue: row.newValue as ApprovalValue }
        : {}),
    });
  }
  return cards;
}

export type ApprovalListQuery = {
  tab: ApprovalTab;
  kind?: ApprovalKind;
  /** Ignored for a viewer who sees only their own. */
  authorId?: string;
  cursor?: ApprovalCursor;
};

export async function approvalList(
  viewer: ApprovalViewer,
  { tab, kind, authorId, cursor }: ApprovalListQuery,
): Promise<ApprovalList> {
  // Once per visit, not for every further page.
  if (!cursor) await refreshSuggestions(scopeOf(viewer));

  const key = sortKey(tab);
  const order = tab === 'waiting' ? 'asc' : 'desc';
  const past = tab === 'waiting' ? 'gt' : 'lt';
  const orderBy: Prisma.SuggestionOrderByWithRelationInput[] = [
    { [key]: order },
    { id: order },
  ];
  const where: Prisma.SuggestionWhereInput[] = [
    scopeOf(viewer),
    tabWhere(tab),
    authorId && viewer.canDecide ? { authorId } : {},
  ];
  const rows: Suggestion[] = [];
  /** The card the next page starts after; null at the end. */
  let last: Suggestion | null = null;
  let lastKind: ApprovalKind | undefined;

  if (tab === 'history') {
    // One list by date: it only grows, so it is never read whole.
    const found = await dbClient.suggestion.findMany({
      where: {
        AND: [
          ...where,
          kind ? { itemType: kind } : {},
          cursor
            ? {
                OR: [
                  { [key]: { [past]: cursor.at } },
                  { [key]: cursor.at, id: { [past]: cursor.id } },
                ],
              }
            : {},
        ],
      },
      orderBy,
      take: APPROVAL_PAGE_SIZE + 1,
    });
    rows.push(...found.slice(0, APPROVAL_PAGE_SIZE));
    if (found.length > rows.length) last = rows[rows.length - 1];
  } else {
    // Read whole, so that a group is never split between pages. It is short:
    // what waits is limited per Helper, and the rest is dismissed.
    const all = await dbClient.suggestion.findMany({
      where: { AND: where },
      orderBy,
    });
    const subjects = await subjectsOf(all);
    const groups = new Map<string, Suggestion[]>();
    all.forEach((row) => {
      const group = subjects.get(row.id)!.key;
      groups.set(group, [...(groups.get(group) ?? []), row]);
    });
    /** A price of a product goes with the products. */
    const rankOf = ([first]: Suggestion[]) =>
      APPROVAL_KINDS.indexOf(
        subjects.get(first.id)!.key.split(':')[0] as ApprovalKind,
      );
    const isPast = (group: Suggestion[]) => {
      if (!cursor) return true;
      const rank = rankOf(group) - APPROVAL_KINDS.indexOf(cursor.kind);
      if (rank !== 0) return rank > 0;
      const [first] = group;
      const by =
        (first[key] ?? first.updatedAt).getTime() - cursor.at.getTime() ||
        (first.id > cursor.id ? 1 : -1) * Number(first.id !== cursor.id);
      return tab === 'waiting' ? by > 0 : by < 0;
    };
    const left = [...groups.values()].filter(
      (group) =>
        // Whole groups: a price filter keeps what else the product changes.
        (!kind || group.some((row) => row.itemType === kind)) && isPast(group),
    );
    // Stable: by time within a kind.
    left.sort((a, b) => rankOf(a) - rankOf(b));
    let taken = 0;
    while (taken < left.length && rows.length < APPROVAL_PAGE_SIZE) {
      rows.push(...left[taken]);
      taken += 1;
    }
    if (taken < left.length) {
      [last] = left[taken - 1];
      lastKind = APPROVAL_KINDS[rankOf(left[taken - 1])];
    }
  }

  return {
    items: await approvalCards(viewer, rows),
    nextCursor: last
      ? `${lastKind ?? last.itemType}_${(last[key] ?? last.updatedAt).getTime()}_${last.id}`
      : null,
    ...(cursor
      ? {}
      : {
          counts: await approvalCounts(viewer),
          authors: await approvalAuthors(viewer),
        }),
  };
}

/**
 * The cards one edit screen needs. Without `ids`: every waiting card of that
 * kind (the list screens). A product's include its prices'.
 */
async function itemWhere(
  kind: ApprovalKind,
  ids: string[],
): Promise<Prisma.SuggestionWhereInput> {
  if (ids.length === 0) return { itemType: kind };
  if (kind !== 'product') return { itemType: kind, itemId: { in: ids } };
  const products = await dbClient.product.findMany({
    where: { id: { in: ids } },
    select: { price: true, tags: true },
  });
  const priceIds = products.flatMap((product) =>
    referencedPriceIds(product.price, product.tags),
  );
  return {
    OR: [
      // The product's own cards, and those of prices that belong to it.
      { scopeKeys: { hasSome: ids.map((id) => `product:${id}`) } },
      { itemType: 'price', itemId: { in: priceIds } },
    ],
  };
}

export async function approvalItemList(
  viewer: ApprovalViewer,
  kind: ApprovalKind,
  ids: string[],
): Promise<ApprovalItemList> {
  const match = {
    AND: [scopeOf(viewer), await itemWhere(kind, ids)],
  };
  await refreshSuggestions(match);
  const where = { AND: [match, tabWhere('waiting')] };
  const oldest = (field: Prisma.StringFilter | string, take: number) =>
    dbClient.suggestion.findMany({
      where: { AND: [where, { field }] },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take,
    });
  // New things first: pickers offer them, so many edits must not push them out.
  const [total, made] = await Promise.all([
    dbClient.suggestion.count({ where }),
    oldest(CREATE_FIELD, ITEM_LIMIT),
  ]);
  const rest = await oldest({ not: CREATE_FIELD }, ITEM_LIMIT - made.length);
  return { total, items: await approvalCards(viewer, [...made, ...rest]) };
}
