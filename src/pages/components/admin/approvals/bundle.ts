/** What the Approvals page does with bundles: all cards about one thing. */
import type { ApprovalCard, ApprovalKind } from '@/lib/suggestions/apiTypes';

/** Cards by `group.key`, groups and their cards in the order they came. */
export const groupCards = (cards: ApprovalCard[]): ApprovalCard[][] => {
  const groups = new Map<string, ApprovalCard[]>();
  cards.forEach((card) => {
    const group = groups.get(card.group.key);
    if (group) group.push(card);
    else groups.set(card.group.key, [card]);
  });
  return [...groups.values()];
};

/** The kind of thing a bundle is about. */
export const bundleKind = (cards: ApprovalCard[]): ApprovalKind =>
  cards[0].group.key.split(':')[0] as ApprovalKind;

export type ChangeType = 'new' | 'change' | 'delete' | 'restore';

export const changeType = (card: ApprovalCard): ChangeType => {
  if (card.isDeletion) return 'delete';
  if (card.field === 'create') return 'new';
  return card.action === 'product.restore' ? 'restore' : 'change';
};

const KIND_WORDS: Record<ApprovalKind, string> = {
  product: 'Product',
  price: 'Price',
  category: 'Category',
  brand: 'Brand',
};

const TYPE_WORDS: Record<ChangeType, string> = {
  new: 'New',
  change: 'Change',
  delete: 'Delete',
  restore: 'Restore',
};

/** The i18n key, e.g. "approvalTypeNewProduct". */
export const typeKey = (type: ChangeType, kind: ApprovalKind): string =>
  `approvalType${TYPE_WORDS[type]}${KIND_WORDS[kind]}`;

/** What happens to the thing itself, whatever else comes along. */
export function bundleType(cards: ApprovalCard[]): ChangeType {
  const kind = bundleKind(cards);
  const own = cards
    .filter((card) => card.kind === kind)
    .map(changeType)
    .find((type) => type !== 'change');
  return own ?? 'change';
}

/**
 * The order to read them in: the new thing, its pictures, its other fields,
 * then the prices that come with it, each with its own fields together.
 */
export function readingOrder(cards: ApprovalCard[]): ApprovalCard[] {
  const kind = bundleKind(cards);
  const things = [...new Set(cards.map((card) => card.itemId))];
  const rank = (card: ApprovalCard) => {
    if (card.kind !== kind) return 3 + things.indexOf(card.itemId);
    if (card.field === 'create') return 0;
    return card.pictures ? 1 : 2;
  };
  return [...cards].sort((a, b) => rank(a) - rank(b));
}

/** Whether the card may be approved or rejected now. */
export const isDecidable = (card: ApprovalCard): boolean =>
  card.actions.approve || card.actions.reject;

/** Whether approving it asks "Are you sure?" first. */
export const isRisky = (card: ApprovalCard): boolean =>
  card.isDeletion || card.needsConfirm;

/** Whether the card may be decided together with those of other things. */
export const isSelectable = (card: ApprovalCard): boolean =>
  isDecidable(card) && !isRisky(card);

/** Parents before their children; the rest keep their order. */
export function parentsFirst(cards: ApprovalCard[]): ApprovalCard[] {
  const byId = new Map(cards.map((card) => [card.id, card]));
  const ordered = new Set<ApprovalCard>();
  const add = (card: ApprovalCard) => {
    if (ordered.has(card)) return;
    card.parentIds.forEach((id) => {
      const parent = byId.get(id);
      if (parent) add(parent);
    });
    ordered.add(card);
  };
  cards.forEach(add);
  return [...ordered];
}
