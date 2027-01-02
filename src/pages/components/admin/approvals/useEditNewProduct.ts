import type {
  ApprovalCard,
  ApprovalItemList,
  ApprovalValue,
} from '@/lib/suggestions/apiTypes';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { AddEditProductProps } from '@/pages/lib/types';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

/** The wanted value of a new product that waits for approval. */
type WantedProduct = {
  name: string;
  categoryId: string;
  brandId: string;
  description: string | null;
  tags: string[];
  videoUrls: string[];
  price: string | null;
  isOutOfStock: boolean;
};

/** The form has one box per video site, and shows only those it is given. */
const VIDEO_BOXES = 3;

/**
 * The product form's values for a waiting new product. A base price or variants
 * naming a price that itself waits for this product are kept as changes of their
 * own, so they are laid over what the creation holds.
 */
function formValues(
  cards: ApprovalCard[],
  productId: string,
): AddEditProductProps | null {
  const own = cards.filter((card) => card.itemId === productId);
  const created = own.find((card) => card.action === 'product.create');
  if (created?.wantedValue == null) return null;
  const wanted = created.wantedValue as unknown as WantedProduct;
  const changed = (field: string): ApprovalValue | undefined =>
    own.find((card) => card.action === 'product.edit' && card.field === field)
      ?.wantedValue;

  const price = changed('price') as string | null | undefined;
  let basePrice = wanted.price;
  if (price !== undefined) basePrice = price == null ? null : `[${price}]`;

  return {
    open: true,
    dialogType: 'edit',
    id: productId,
    name: wanted.name,
    description: wanted.description,
    imageUrls: [],
    price: basePrice,
    tags: (changed('tags') as string[] | undefined) ?? wanted.tags,
    videoUrls: Array.from(
      { length: Math.max(VIDEO_BOXES, wanted.videoUrls.length) },
      (_, index) => wanted.videoUrls[index] ?? '',
    ),
    categoryId: wanted.categoryId,
    brandId: wanted.brandId,
    isOutOfStock: wanted.isOutOfStock,
    isRecommended: false,
  };
}

/**
 * A Helper's "Correct" on a new product: `ask(card)`, then the product form with
 * `args` while it is set. Saving it updates the waiting suggestion.
 */
export default function useEditNewProduct(
  accessToken: string | null | undefined,
  /** After the form is closed, or when the product no longer waits. */
  onDone: () => void | Promise<void>,
) {
  const t = useTranslations();
  const fetchWithCreds = useFetchWithCreds();
  const [args, setArgs] = useState<AddEditProductProps | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  const ask = async (card: ApprovalCard) => {
    if (!accessToken || running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      // Asked now: the list on screen may be older than the last correction.
      const res = await fetchWithCreds<ApprovalItemList>({
        accessToken,
        path: `/api/approvals/item?itemType=product&id=${encodeURIComponent(
          card.itemId,
        )}`,
        method: 'GET',
      });
      if (!res.success || !res.data) {
        setError(t('approvalActionError'));
        return;
      }
      const values = formValues(res.data.items, card.itemId);
      if (values) setArgs(values);
      else await onDone();
    } catch {
      setError(t('approvalActionError'));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const close = () => {
    setArgs(null);
    onDone();
  };

  return {
    args,
    busy,
    ask,
    close,
    /** For the form's own errors, which come as translation keys. */
    report: (key: string) => setError(t(key)),
    notice: error ? { severity: 'error' as const, message: error } : null,
    closeNotice: () => setError(null),
  };
}
