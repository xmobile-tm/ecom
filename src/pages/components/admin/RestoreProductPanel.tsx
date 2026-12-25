import { isHelperGrade } from '@/lib/roles';
import type { DeletedProductItem } from '@/pages/api/product/deleted.page';
import { ConfirmPanel } from '@/pages/components/admin/approvals/DecisionPanels';
import useWaitingNewThings, {
  mergeWaitingNewThings,
} from '@/pages/components/admin/approvals/useWaitingNewThings';
import { fetchBrands } from '@/pages/lib/apis';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { parseName } from '@/pages/lib/utils';
import {
  categoryMenuItems,
  flattenCategories,
} from '@/pages/product/components/categoryOptions';
import { MenuItem, TextField, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useEffect, useMemo, useState } from 'react';

/** Only what the deleted product is missing. */
export type RestoreChoice = { categoryId?: string; brandId?: string };

type Props = {
  product: DeletedProductItem;
  open: boolean;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (choice: RestoreChoice) => void;
};

/**
 * "Restore this?" from the bottom of the screen, asking for a category when the
 * product's own is deleted and for a brand when it has none.
 */
export default function RestoreProductPanel({
  product,
  open,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const t = useTranslations();
  const locale = useRouter().locale ?? 'ru';
  const { user } = useUserContext();
  const needsCategory = product.category.deleted;
  const needsBrand = product.brand == null;

  const [categoryId, setCategoryId] = useState('');
  const [brandId, setBrandId] = useState('');
  const [tried, setTried] = useState(false);
  const [brands, setBrands] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    if (!needsBrand) return;
    fetchBrands().then(setBrands).catch(console.error);
  }, [needsBrand]);

  const { categories } = useCategoryContext();
  // A Helper may pick their own new ones that still wait.
  const waitingCategories = useWaitingNewThings('category');
  const waitingBrands = useWaitingNewThings('brand');
  const categoryOptions = useMemo(
    () =>
      mergeWaitingNewThings(
        flattenCategories(categories, locale).map((option) => ({
          ...option,
          level: option.depth,
        })),
        waitingCategories,
        ({ id, label }, level) => ({ id, name: label, depth: level, level }),
      ),
    [categories, locale, waitingCategories],
  );
  const brandOptions = useMemo(
    () =>
      mergeWaitingNewThings<{ id: string; name: string }>(
        brands,
        waitingBrands,
        ({ id, label }) => ({ id, name: label }),
      ),
    [brands, waitingBrands],
  );

  const confirm = () => {
    if ((needsCategory && !categoryId) || (needsBrand && !brandId)) {
      setTried(true);
      return;
    }
    onConfirm({
      ...(needsCategory && { categoryId }),
      ...(needsBrand && { brandId }),
    });
  };

  return (
    <ConfirmPanel
      open={open}
      title={t('restoreProductTitle')}
      confirmLabel={t('restore')}
      busy={busy}
      onCancel={onCancel}
      onConfirm={confirm}
    >
      <Typography>
        {t('confirmRestoreProduct', {
          name: parseName(product.name, locale),
        })}
      </Typography>
      {needsCategory && (
        <TextField
          select
          fullWidth
          label={t('selectCategory')}
          value={categoryId}
          onChange={(event) => setCategoryId(event.target.value)}
          disabled={busy}
          error={tried && !categoryId}
          helperText={t('categoryDeletedMark')}
        >
          {categoryMenuItems(categoryOptions)}
        </TextField>
      )}
      {needsBrand && (
        <TextField
          select
          fullWidth
          label={t('chooseBrand')}
          value={brandId}
          onChange={(event) => setBrandId(event.target.value)}
          disabled={busy}
          error={tried && !brandId}
          helperText={tried && !brandId ? t('brandRequired') : undefined}
        >
          {brandOptions.map(({ id, name }) => (
            <MenuItem key={id} value={id}>
              {name}
            </MenuItem>
          ))}
        </TextField>
      )}
      {isHelperGrade(user?.grade) && (
        <Typography variant="body2" color="text.secondary">
          {t('deleteNeedsApproval')}
        </Typography>
      )}
    </ConfirmPanel>
  );
}
