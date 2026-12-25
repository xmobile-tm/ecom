import type { ApprovalCard } from '@/lib/suggestions/apiTypes';
import {
  mergeWaitingNewThings,
  useNewThingsOf,
  WaitingNewThing,
} from '@/pages/components/admin/approvals/useWaitingNewThings';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';

/** `name` is what typing matches; `label` is what a picker shows. */
export type BrandOption = { id: string; name: string; label: string };

/**
 * The brands a picker offers: the live ones and, for a Helper, their waiting
 * new ones. `cards` come from `useWaitingSuggestions` of the brands.
 */
export default function useBrandOptions(
  brands: { id: string; name: string }[],
  cards: ApprovalCard[],
) {
  const t = useTranslations();
  const waiting = useNewThingsOf(cards, 'brand');
  // Just sent for approval: offered until the cards are loaded again.
  const [sent, setSent] = useState<{ id: string; name: string }[]>([]);

  // Once the cards have it, they decide: a withdrawn brand must disappear.
  useEffect(() => {
    setSent((prev) => {
      const next = prev.filter(
        (brand) => !waiting.some((thing) => thing.id === brand.id),
      );
      return next.length === prev.length ? prev : next;
    });
  }, [waiting]);

  const options = useMemo(() => {
    const early: WaitingNewThing[] = sent
      .filter((brand) => !waiting.some((thing) => thing.id === brand.id))
      .map(({ id, name }) => ({
        id,
        name,
        label: t('waitingNewThing', { name }),
        parentId: null,
        value: undefined,
      }));
    return mergeWaitingNewThings<BrandOption>(
      brands.map(({ id, name }) => ({ id, name, label: name })),
      [...waiting, ...early],
      ({ id, name, label }) => ({ id, name, label }),
    );
  }, [brands, waiting, sent, t]);

  const addSent = useCallback(
    (id: string, name: string) => setSent((prev) => [...prev, { id, name }]),
    [],
  );
  const forget = useCallback(
    (id: string) => setSent((prev) => prev.filter((brand) => brand.id !== id)),
    [],
  );

  return { options, addSent, forget };
}
