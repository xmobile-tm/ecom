import {
  AdminActivityInput,
  FieldChange,
  writeAdminActivities,
} from '@/lib/adminActivity';
import type { Suggestion } from '@prisma/client';

import {
  APPROVAL,
  CATEGORY_IMAGES,
  CATEGORY_REORDER,
  CATEGORY_ROOT,
  PRODUCT_RESTORE,
} from './handlers/common';
import { isPlaceholder } from './placeholders';
import { getSuggestionHandler } from './registry';
import type { Person, SuggestionDescription } from './types';

/**
 * Declined suggestions in the admin activity log. An approved one is logged by
 * the change it makes; a declined one makes none, so what was suggested is kept
 * here in the same `meta` shape (see `activitySentence`).
 */

type Entity = AdminActivityInput['entity'];
type SuggestedAction = 'CREATE' | 'UPDATE' | 'DELETE';
type Line = SuggestionDescription['lines'][number];

const ENTITIES: Record<string, Entity> = {
  product: 'PRODUCT',
  price: 'PRICE',
  category: 'CATEGORY',
  brand: 'BRAND',
};

/** Card labels whose old and new values the log shows, by its field names. */
const CHANGES: Record<string, string> = {
  [APPROVAL.name]: 'name',
  [APPROVAL.brand]: 'brand',
  [APPROVAL.category]: 'category',
  [APPROVAL.parentCategory]: 'parent',
  [APPROVAL.product]: 'product',
  [APPROVAL.basePrice]: 'basePrice',
  [APPROVAL.priceUsd]: 'price',
  [APPROVAL.priceTmt]: 'priceInTmt',
  [APPROVAL.shownPrice]: 'displayPriceTmt',
  [APPROVAL.salePrice]: 'salePriceTmt',
};
/** Too long for the log, which only says they were edited. */
const EDITED: Record<string, string> = {
  [APPROVAL.description]: 'description',
  [APPROVAL.variants]: 'tags',
  [APPROVAL.videos]: 'videos',
};
/** Yes or no in the log; the word that means yes. */
const FLAGS: Record<string, { field: string; yes: string }> = {
  [APPROVAL.stock]: { field: 'outOfStock', yes: APPROVAL.outOfStock },
  [APPROVAL.popular]: { field: 'popular', yes: APPROVAL.isPopular },
};

const valueOf = (value: string | null) =>
  value === APPROVAL.none ? null : value;

function updateMeta(lines: Line[], isCategoryImage: boolean) {
  if (isCategoryImage) return { imageChanged: true };
  const changes: Record<string, FieldChange> = {};
  const edited: string[] = [];
  const images: Record<string, number | true> = {};
  lines.forEach(({ label, from, to }) => {
    if (CHANGES[label]) {
      changes[CHANGES[label]] = { from: valueOf(from), to: valueOf(to) };
    } else if (FLAGS[label]) {
      const { field, yes } = FLAGS[label];
      changes[field] = { from: from === yes, to: to === yes };
    } else if (EDITED[label]) {
      edited.push(EDITED[label]);
    } else if (label === APPROVAL.imagesAdded) {
      images.imagesAdded = Number(to);
    } else if (label === APPROVAL.imagesRemoved) {
      images.imagesRemoved = Number(to);
    } else if (
      label === APPROVAL.imagesReordered ||
      label === APPROVAL.imagesMain
    ) {
      images.imagesReordered = true;
    }
  });
  return { changes, ...(edited.length > 0 ? { edited } : {}), ...images };
}

function createMeta(lines: Line[]) {
  const wanted = (label: string) =>
    lines.find((line) => line.label === label)?.to;
  const parent = wanted(APPROVAL.parentCategory);
  return Object.fromEntries(
    Object.entries({
      category: wanted(APPROVAL.category),
      parent: parent === APPROVAL.topLevel ? undefined : parent,
      price: wanted(APPROVAL.priceUsd),
      product: wanted(APPROVAL.product),
    }).filter(([, value]) => value != null),
  );
}

function detailsOf(
  row: Suggestion,
  suggestedAction: SuggestedAction,
  lines: Line[],
) {
  if (row.action === CATEGORY_REORDER) return { kind: 'REORDER_CHILDREN' };
  if (row.action === PRODUCT_RESTORE) return { kind: 'RESTORE' };
  if (suggestedAction === 'CREATE') return createMeta(lines);
  if (suggestedAction === 'UPDATE') {
    return updateMeta(lines, row.action === CATEGORY_IMAGES);
  }
  return {};
}

const suggestedActionOf = ({ action }: Suggestion): SuggestedAction => {
  if (action.endsWith('.create')) return 'CREATE';
  return action.endsWith('.delete') ? 'DELETE' : 'UPDATE';
};

async function activityOf(
  row: Suggestion,
  decider: Person,
): Promise<AdminActivityInput[]> {
  const entity = ENTITIES[row.itemType];
  const handler = getSuggestionHandler(row.action);
  if (!entity || !handler) return [];
  // As the admin saw it: a card that waits also shows the figures that follow
  // from the ones asked for, and declining changed none of them.
  const { itemName, lines } = await handler.describe({
    ...row,
    status: 'WAITING',
  });
  const suggestedAction = suggestedActionOf(row);
  return [
    {
      userId: decider.id,
      entity,
      action: 'DECLINE',
      entityId:
        row.itemId === CATEGORY_ROOT || isPlaceholder(row.itemId)
          ? null
          : row.itemId,
      meta: {
        name: itemName,
        ...detailsOf(row, suggestedAction, lines),
        suggestedAction,
        suggestionId: row.id,
        suggestedById: row.authorId,
        suggestedBy: row.authorName,
        declinedBy: decider.name,
        ...(row.reason ? { declineReason: row.reason } : {}),
      },
    },
  ];
}

/** Never rejects: a logging failure must not fail the decision. */
export async function recordSuggestionsDeclined(
  rows: Suggestion[],
  decider: Person,
): Promise<void> {
  const inputs: AdminActivityInput[] = [];
  // eslint-disable-next-line no-restricted-syntax -- one at a time: small VM
  for (const row of rows) {
    try {
      // eslint-disable-next-line no-await-in-loop
      inputs.push(...(await activityOf(row, decider)));
    } catch (error) {
      console.warn('[suggestions] could not log the decline of', row.id, error);
    }
  }
  await writeAdminActivities(inputs);
}
