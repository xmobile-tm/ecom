import { ConfirmPanel } from '@/pages/components/admin/approvals/DecisionPanels';
import type { ProductMoveResult } from '@/pages/api/product/move.page';
import { isHelperRefusal, isSentForApproval } from '@/pages/lib/helperRefusal';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { serverMessageKey } from '@/pages/lib/serverMessageKey';
import { parseName } from '@/pages/lib/utils';
import {
  categoryMenuItems,
  CategoryOption,
} from '@/pages/product/components/categoryOptions';
import {
  Alert,
  Box,
  Button,
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';

type Selected = { id: string; name: string };

type Summary = {
  moved: number;
  unchanged: number;
  notFound: number;
  refused: { id: string; name: string; reason: string | null }[];
};

type Props = {
  selected: Selected[];
  /** The most one move takes. */
  max: number;
  /** More than `max` was asked for. */
  limitHit: boolean;
  options: CategoryOption[];
  isHelper: boolean;
  accessToken: string;
  onClear: () => void;
  /** These are moved, or a Helper's now wait for approval. */
  onMoved: (productIds: string[]) => void;
  onError: (messageKey: string) => void;
};

/**
 * Stays at the bottom of the product list: what is selected, the panel that
 * moves it into one category, and what came of the last move.
 */
export default function MoveProductsBar({
  selected,
  max,
  limitHit,
  options,
  isHelper,
  accessToken,
  onClear,
  onMoved,
  onError,
}: Props) {
  const t = useTranslations();
  const locale = useRouter().locale ?? 'tk';
  const fetchWithCreds = useFetchWithCreds();
  const [panelOpen, setPanelOpen] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [categoryMissing, setCategoryMissing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);
  const count = selected.length;

  // A new selection makes the last move old news.
  useEffect(() => {
    if (count > 0) setSummary(null);
  }, [count]);

  const openPanel = () => {
    setCategoryId('');
    setCategoryMissing(false);
    setPanelOpen(true);
  };

  const move = async () => {
    if (!categoryId) {
      setCategoryMissing(true);
      return;
    }
    const productIds = selected.map((product) => product.id);
    setMoving(true);
    try {
      const response = await fetchWithCreds<{ results: ProductMoveResult[] }>({
        accessToken,
        path: '/api/product/move',
        method: 'POST',
        body: { productIds, categoryId },
      });
      if (response.success && response.data) {
        const { results } = response.data;
        const of = (result: ProductMoveResult['result']) =>
          results.filter((row) => row.result === result);
        setSummary({
          moved: of('moved').length,
          unchanged: of('unchanged').length,
          notFound: of('notFound').length,
          refused: of('refused').map((row) => {
            const key = serverMessageKey(row.reason);
            return {
              id: row.id,
              name:
                selected.find((product) => product.id === row.id)?.name ??
                parseName(row.name ?? '', locale),
              reason: key ? t(key) : null,
            };
          }),
        });
        onMoved(results.filter((r) => r.result !== 'refused').map((r) => r.id));
        onClear();
      } else if (isSentForApproval(response)) {
        // The admin layout says it was sent; nothing has moved yet.
        onMoved(productIds);
        onClear();
      } else if (!isHelperRefusal(response)) {
        onError(serverMessageKey(response.message) ?? 'moveProductsError');
        // Some may have moved before it failed: the list is read again.
        onMoved([]);
      }
    } catch (error) {
      console.error(error);
      onError('moveProductsError');
      onMoved([]);
    } finally {
      setMoving(false);
      setPanelOpen(false);
    }
  };

  const category = options.find((option) => option.id === categoryId);

  return (
    <>
      {(count > 0 || summary) && (
        <Paper
          elevation={4}
          sx={{
            position: 'sticky',
            bottom: 0,
            zIndex: (theme) => theme.zIndex.appBar,
            p: 1,
            pb: 'calc(8px + env(safe-area-inset-bottom))',
            maxHeight: '50dvh',
            overflowY: 'auto',
            overflowWrap: 'anywhere',
          }}
        >
          {count > 0 ? (
            <Box className="flex flex-col gap-1">
              {limitHit && (
                <Alert severity="warning">
                  {t('productsSelectionLimit', { max })}
                </Alert>
              )}
              <Box className="flex flex-row flex-wrap items-center gap-2">
                <Typography sx={{ flex: '1 1 auto', fontWeight: 600 }}>
                  {t('productsSelectedCount', { count })}
                </Typography>
                <Button
                  color="inherit"
                  onClick={onClear}
                  sx={{ minHeight: 44 }}
                >
                  {t('approvalClearSelection')}
                </Button>
                <Button
                  variant="contained"
                  onClick={openPanel}
                  sx={{ minHeight: 44 }}
                >
                  {t('moveToCategory')}
                </Button>
              </Box>
            </Box>
          ) : (
            summary && (
              <Alert
                severity={
                  summary.refused.length > 0 || summary.notFound > 0
                    ? 'warning'
                    : 'success'
                }
                onClose={() => setSummary(null)}
              >
                {t('moveProductsSummary', {
                  moved: summary.moved,
                  unchanged: summary.unchanged,
                  notFound: summary.notFound,
                  refused: summary.refused.length,
                })}
                {summary.refused.length > 0 && (
                  <>
                    <Typography variant="body2" sx={{ mt: 1 }}>
                      {t('moveProductsRefused')}
                    </Typography>
                    <Box component="ul" sx={{ m: 0, pl: 2 }}>
                      {summary.refused.map((row) => (
                        <li key={row.id}>
                          {row.reason
                            ? `${row.name} \u2014 ${row.reason}`
                            : row.name}
                        </li>
                      ))}
                    </Box>
                  </>
                )}
              </Alert>
            )
          )}
        </Paper>
      )}

      <ConfirmPanel
        open={panelOpen}
        title={t('moveToCategory')}
        confirmLabel={t('moveToCategory')}
        busy={moving}
        onCancel={() => setPanelOpen(false)}
        onConfirm={move}
      >
        <TextField
          select
          label={t('selectCategory')}
          value={categoryId}
          error={categoryMissing && !categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
        >
          {categoryMenuItems(options)}
        </TextField>
        {category && (
          <Typography>
            {t('confirmMoveProducts', { count, category: category.name })}
          </Typography>
        )}
        {isHelper && (
          <Typography variant="body2" color="text.secondary">
            {t('deleteNeedsApproval')}
          </Typography>
        )}
      </ConfirmPanel>
    </>
  );
}
