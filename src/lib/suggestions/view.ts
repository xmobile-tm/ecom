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
import { APPROVAL, CATEGORY_ROOT } from './handlers/common';
import { withLiveLines } from './liveLines';
import { CREATE_FIELD, isPlaceholder } from './placeholders';
import { getSuggestionHandler } from './registry';
import type { SuggestionDescription } from './types';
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

/** "<kind>_<time>_<id>" of the last card of a page. */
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

async function authorStates(ids: string[]) {
  const users = await dbClient.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, grade: true, deletedAt: true },
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  return (id: string) => authorState(byId.get(id));
}

/** Everyone who has a suggestion the viewer may see. */
async function approvalAuthors(
  viewer: ApprovalViewer,
): Promise<ApprovalAuthor[]> {
  const rows = await dbClient.suggestion.groupBy({
    by: ['authorId'],
    where: scopeOf(viewer),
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

async function describe(row: Suggestion): Promise<SuggestionDescription> {
  try {
    const handler = getSuggestionHandler(row.action);
    if (handler) return await handler.describe(row);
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

/** The parents of each card and of everything above it, oldest first. */
async function ancestryOf(
  rows: Suggestion[],
): Promise<Map<string, Suggestion[]>> {
  const parents = new Map<string, Suggestion[]>();
  let level = rows.map((row) => row.id);
  while (level.length > 0) {
    const found = await dbClient.suggestion.findMany({
      where: { id: { in: level }, parents: { some: {} } },
      select: {
        id: true,
        parents: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    found.forEach((row) => parents.set(row.id, row.parents));
    level = [
      ...new Set(
        found.flatMap((row) => row.parents.map((parent) => parent.id)),
      ),
    ].filter((id) => !parents.has(id));
  }
  return parents;
}

const createsThing = (row: Suggestion): boolean =>
  row.field === CREATE_FIELD && isPlaceholder(row.itemId);

/**
 * The new thing a card is shown under: the topmost creation above it. With
 * several (one card may depend on a new category and a new brand) a category
 * comes first, then the oldest, so that siblings agree.
 */
function rootCreationOf(
  id: string,
  parents: Map<string, Suggestion[]>,
): Suggestion | undefined {
  const above = (from: string) => {
    const found = new Map<string, Suggestion>();
    const walk = (child: string) => {
      (parents.get(child) ?? []).forEach((parent) => {
        if (found.has(parent.id)) return;
        found.set(parent.id, parent);
        walk(parent.id);
      });
    };
    walk(from);
    return [...found.values()];
  };
  const rank = (row: Suggestion) => (row.itemType === 'category' ? 0 : 1);
  return above(id)
    .filter((row) => createsThing(row) && !above(row.id).some(createsThing))
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        a.createdAt.getTime() - b.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    )[0];
}

/** A new thing's group; once made it shares the group of the real one. */
const creationKey = (row: Suggestion): string =>
  `${row.itemType}:${row.resultId ?? row.itemId}`;

/**
 * The product each price card's price belongs to, by suggestion id. A new price
 * not made yet says so in its wanted value, a deleted one only in the delete's
 * own snapshot.
 */
async function priceOwners(
  rows: Suggestion[],
): Promise<Map<string, string | null>> {
  const priceRows = rows.filter((row) => row.itemType === 'price');
  const priceIdOf = (row: Suggestion) => row.resultId ?? row.itemId;
  const prices = await dbClient.prices.findMany({
    where: { id: { in: priceRows.map(priceIdOf) } },
    select: { id: true, productId: true },
  });
  const live = new Map(prices.map((price) => [price.id, price.productId]));
  return new Map(
    priceRows.map((row) => {
      const stored = (row.field === 'delete' ? row.oldValue : row.newValue) as {
        productId?: string | null;
      } | null;
      const id = priceIdOf(row);
      return [row.id, live.has(id) ? live.get(id)! : stored?.productId ?? null];
    }),
  );
}

/** The product or category each card belongs under. */
async function groupsOf(rows: Suggestion[]) {
  const owner = await priceOwners(rows);
  const products = await dbClient.product.findMany({
    where: {
      id: { in: [...owner.values()].filter((id): id is string => !!id) },
    },
    select: { id: true, name: true, imgUrls: true },
  });
  const productById = new Map(products.map((p) => [p.id, p]));

  return (row: Suggestion, card: { name: string; picture: string | null }) => {
    const productId = owner.get(row.id);
    const product = productId ? productById.get(productId) : undefined;
    if (product) {
      return {
        key: `product:${product.id}`,
        name: categoryLabel(product.name),
        pictureUrl: productThumbnailUrl(product.imgUrls[0] ?? null) ?? null,
      };
    }
    return {
      key: createsThing(row)
        ? creationKey(row)
        : `${row.itemType}:${
            row.itemId === CATEGORY_ROOT ? CATEGORY_ROOT : row.itemId
          }`,
      name: card.name,
      pictureUrl: card.picture,
    };
  };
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
  const parents = await ancestryOf(rows);
  // Those above too: a new price of a product is shown under that product.
  const groupOf = await groupsOf([...rows, ...[...parents.values()].flat()]);
  const rootGroups = new Map<string, ApprovalCard['group']>();
  const rootGroup = async (root: Suggestion) => {
    let group = rootGroups.get(root.id);
    if (!group) {
      const description = await describe(root);
      group = groupOf(root, {
        name: description.itemName,
        picture: pictureOf(root, description.pictureUrl),
      });
      rootGroups.set(root.id, group);
    }
    return group;
  };

  const cards: ApprovalCard[] = [];
  for (const row of rows) {
    const description = await describe(row);
    // The same words for the live value: described as the value before.
    // Pictures show theirs as a list of its own instead.
    const live =
      recorded.has(row.id) && !description.pictures
        ? (await describe({ ...row, oldValue: row.liveValue })).lines
        : null;
    const picture = pictureOf(row, description.pictureUrl);
    const root = rootCreationOf(row.id, parents);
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
      itemName: description.itemName,
      pictureUrl: picture,
      group: root
        ? await rootGroup(root)
        : groupOf(row, { name: description.itemName, picture }),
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
  // One kind after another, so that a section is not split between pages.
  // History has no sections: it is one list by date (`undefined`, any kind).
  let kinds: (ApprovalKind | undefined)[] = APPROVAL_KINDS;
  if (kind || tab === 'history') kinds = [kind];
  else if (cursor) kinds = kinds.slice(kinds.indexOf(cursor.kind));
  // One more than a page, to know whether there is a next one.
  const found: Suggestion[] = [];
  for (const itemType of kinds) {
    if (found.length > APPROVAL_PAGE_SIZE) break;
    const more = await dbClient.suggestion.findMany({
      where: {
        AND: [
          scopeOf(viewer),
          tabWhere(tab),
          itemType ? { itemType } : {},
          authorId && viewer.canDecide ? { authorId } : {},
          cursor && (!itemType || cursor.kind === itemType)
            ? {
                OR: [
                  { [key]: { [past]: cursor.at } },
                  { [key]: cursor.at, id: { [past]: cursor.id } },
                ],
              }
            : {},
        ],
      },
      orderBy: [{ [key]: order }, { id: order }],
      take: APPROVAL_PAGE_SIZE + 1 - found.length,
    });
    found.push(...more);
  }
  const rows = found.slice(0, APPROVAL_PAGE_SIZE);
  const last = rows[rows.length - 1];

  return {
    items: await approvalCards(viewer, rows),
    nextCursor:
      found.length > rows.length
        ? `${last.itemType}_${(last[key] ?? last.updatedAt).getTime()}_${last.id}`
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
