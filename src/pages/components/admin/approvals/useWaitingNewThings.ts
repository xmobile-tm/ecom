import { isHelperGrade } from '@/lib/roles';
import type { ApprovalCard, ApprovalValue } from '@/lib/suggestions/apiTypes';
import useWaitingSuggestions from '@/pages/components/admin/approvals/useWaitingSuggestions';
import { useUserContext } from '@/pages/lib/UserContext';
import { parseName } from '@/pages/lib/utils';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useMemo } from 'react';

/** The kinds a picker offers. */
export type WaitingNewKind = 'category' | 'brand' | 'price';

/** A thing a Helper suggested creating, which pickers can already choose. */
export type WaitingNewThing = {
  /** The `new-<uuid>` placeholder; send it like a real id. */
  id: string;
  /** In the screen's language, without the mark. */
  name: string;
  /** `name` marked as waiting for approval. */
  label: string;
  /** A category's wanted parent, which may be waiting too; null otherwise. */
  parentId: string | null;
  /** The whole wanted value, e.g. a price's amounts. */
  value: ApprovalValue | undefined;
};

const valueText = (value: ApprovalValue | undefined, key: string) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const found = value[key];
  return typeof found === 'string' && found !== '' ? found : null;
};

/**
 * The waiting new things among cards already loaded with
 * `useWaitingSuggestions({ itemType, ids: 'all' })`. Only a Helper has any: the
 * server lets nobody but the author use a placeholder.
 */
export function useNewThingsOf(
  cards: ApprovalCard[],
  itemType: WaitingNewKind,
): WaitingNewThing[] {
  const t = useTranslations();
  const locale = useRouter().locale ?? 'ru';
  const { user } = useUserContext();
  const isHelper = isHelperGrade(user?.grade);

  return useMemo(() => {
    if (!isHelper) return [];
    return cards
      .filter(
        (card) =>
          card.isMine &&
          card.status === 'WAITING' &&
          card.action === `${itemType}.create`,
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((card) => {
        const value = card.wantedValue;
        // A category's name holds every language; `itemName` is the English.
        const stored =
          itemType === 'category' ? valueText(value, 'name') : null;
        const name = (stored && parseName(stored, locale)) || card.itemName;
        return {
          id: card.itemId,
          name,
          label: t('waitingNewThing', { name }),
          parentId:
            itemType === 'category' ? valueText(value, 'predecessorId') : null,
          value,
        };
      });
  }, [cards, itemType, isHelper, locale, t]);
}

/** The same with its own request, for a form that holds no suggestions. */
export default function useWaitingNewThings(
  itemType: WaitingNewKind,
  { refreshKey }: { refreshKey?: string | number } = {},
): WaitingNewThing[] {
  const { user } = useUserContext();
  const { cards } = useWaitingSuggestions({
    itemType,
    ids: isHelperGrade(user?.grade) ? 'all' : undefined,
    refreshKey,
  });
  return useNewThingsOf(cards, itemType);
}

/**
 * Picker options with the waiting new things added. One with a parent goes
 * after that parent's subtree, a `level` deeper, and is left out when the
 * parent is not offered. The others go at the end.
 */
export function mergeWaitingNewThings<T extends { id: string; level?: number }>(
  options: T[],
  things: WaitingNewThing[],
  toOption: (thing: WaitingNewThing, level: number) => T,
): T[] {
  const merged = [...options];
  let left = things.filter(
    (thing) => !options.some((option) => option.id === thing.id),
  );
  const place = (thing: WaitingNewThing): boolean => {
    if (thing.parentId == null) {
      merged.push(toOption(thing, 0));
      return true;
    }
    const at = merged.findIndex((option) => option.id === thing.parentId);
    if (at < 0) return false;
    const level = merged[at].level ?? 0;
    let end = at + 1;
    while (end < merged.length && (merged[end].level ?? 0) > level) end += 1;
    merged.splice(end, 0, toOption(thing, level + 1));
    return true;
  };
  // Again while something was placed: a parent may come after its child.
  let before = 0;
  while (left.length !== before) {
    before = left.length;
    left = left.filter((thing) => !place(thing));
  }
  return merged;
}
