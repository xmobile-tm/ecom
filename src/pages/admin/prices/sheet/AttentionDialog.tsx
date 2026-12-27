import { rateForPrice } from '@/lib/dollarRates';
import { baseOf, type PriceBase } from '@/lib/priceSheetSave';
import { regularPriceOf } from '@/pages/lib/priceDisplay';
import { hairline, muted, navy } from '@/styles/theme';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef } from 'react';

import type { SheetEdit, SheetEdits, SheetPrice, SheetRate } from './types';

export interface AttentionDialogProps {
  open: boolean;
  edits: SheetEdits;
  pricesById: Map<string, SheetPrice>;
  rates: SheetRate[];
  categoryNames: Map<string, string>;
  onKeepMine: (id: string) => void;
  onKeepTheirs: (id: string) => void;
  onDiscard: (ids: string[]) => void;
  onClose: () => void;
}

interface DiffRow {
  key: string;
  label: string;
  mine: string;
  theirs: string;
}

function sameNum(a: string, b: string): boolean {
  const ta = a.trim();
  const tb = b.trim();
  if (ta === tb) return true;
  if (ta === '' || tb === '') return false;
  const na = Number(ta);
  const nb = Number(tb);
  return Number.isFinite(na) && Number.isFinite(nb) && na === nb;
}

function sameNullableNum(a: string | null, b: string | null): boolean {
  const na = a == null || a.trim() === '' ? null : a;
  const nb = b == null || b.trim() === '' ? null : b;
  if (na == null && nb == null) return true;
  if (na == null || nb == null) return false;
  return sameNum(na, nb);
}

function mineBaseOf(edit: SheetEdit, theirs: PriceBase): PriceBase {
  const { patch } = edit;
  return {
    name: patch.name !== undefined ? patch.name : theirs.name,
    price: patch.price !== undefined ? patch.price : theirs.price,
    priceInTmt:
      patch.priceInTmt !== undefined ? patch.priceInTmt : theirs.priceInTmt,
    displayPriceTmt:
      'displayPriceTmt' in patch && patch.displayPriceTmt !== undefined
        ? patch.displayPriceTmt
        : theirs.displayPriceTmt,
    salePriceTmt:
      'salePriceTmt' in patch && patch.salePriceTmt !== undefined
        ? patch.salePriceTmt
        : theirs.salePriceTmt,
    categoryId:
      'categoryId' in patch && patch.categoryId !== undefined
        ? patch.categoryId
        : theirs.categoryId,
    dollarRateId:
      'dollarRateId' in patch && patch.dollarRateId !== undefined
        ? patch.dollarRateId
        : theirs.dollarRateId,
    isOutOfStock:
      patch.isOutOfStock !== undefined
        ? patch.isOutOfStock
        : theirs.isOutOfStock,
  };
}

export default function AttentionDialog({
  open,
  edits,
  pricesById,
  rates,
  categoryNames,
  onKeepMine,
  onKeepTheirs,
  onDiscard,
  onClose,
}: AttentionDialogProps) {
  const t = useTranslations();

  const items = useMemo(
    () => Object.values(edits).filter((edit) => edit.notice != null),
    [edits],
  );

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (open && items.length === 0) {
      onCloseRef.current();
    }
  }, [open, items.length]);

  const formatRate = (rateId: number | null): string => {
    const found = rateForPrice({ dollarRateId: rateId }, rates);
    return found ? `${found.name} (${found.rate})` : '—';
  };

  const formatCategory = (categoryId: string | null): string => {
    if (!categoryId) return t('noCategory');
    return categoryNames.get(categoryId) ?? categoryId;
  };

  const formatStock = (outOfStock: boolean): string =>
    outOfStock ? t('outOfStock') : t('no');

  const diffRowsFor = (edit: SheetEdit, theirs: PriceBase): DiffRow[] => {
    const mine = mineBaseOf(edit, theirs);
    const diffs: DiffRow[] = [];

    if (mine.name !== theirs.name) {
      diffs.push({
        key: 'name',
        label: t('priceColumnName'),
        mine: mine.name,
        theirs: theirs.name,
      });
    }
    if (!sameNum(mine.price, theirs.price)) {
      diffs.push({
        key: 'usd',
        label: 'USD',
        mine: mine.price,
        theirs: theirs.price,
      });
    }
    if (!sameNum(mine.priceInTmt, theirs.priceInTmt)) {
      diffs.push({
        key: 'tmt',
        label: 'MANAT',
        mine: mine.priceInTmt,
        theirs: theirs.priceInTmt,
      });
    }
    const mineDisplay = regularPriceOf(mine);
    const theirsDisplay = regularPriceOf(theirs);
    if (!sameNum(mineDisplay, theirsDisplay)) {
      diffs.push({
        key: 'display',
        label: t('priceColumnDisplay'),
        mine: mineDisplay,
        theirs: theirsDisplay,
      });
    }
    if (!sameNullableNum(mine.salePriceTmt, theirs.salePriceTmt)) {
      diffs.push({
        key: 'sale',
        label: t('salePrice'),
        mine: mine.salePriceTmt ?? '—',
        theirs: theirs.salePriceTmt ?? '—',
      });
    }
    if ((mine.dollarRateId ?? null) !== (theirs.dollarRateId ?? null)) {
      diffs.push({
        key: 'rate',
        label: 'Kurs',
        mine: formatRate(mine.dollarRateId),
        theirs: formatRate(theirs.dollarRateId),
      });
    }
    if ((mine.categoryId ?? null) !== (theirs.categoryId ?? null)) {
      diffs.push({
        key: 'category',
        label: t('category'),
        mine: formatCategory(mine.categoryId),
        theirs: formatCategory(theirs.categoryId),
      });
    }
    if (mine.isOutOfStock !== theirs.isOutOfStock) {
      diffs.push({
        key: 'stock',
        label: t('outOfStock'),
        mine: formatStock(mine.isOutOfStock),
        theirs: formatStock(theirs.isOutOfStock),
      });
    }

    return diffs;
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontSize: 18, fontWeight: 700 }}>
        {t('priceSheetConflictTitle')}
      </DialogTitle>
      <DialogContent
        dividers
        sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}
      >
        {items.map((edit) => {
          const current = pricesById.get(edit.id);
          const title =
            current?.name ?? edit.theirs?.name ?? edit.base.name ?? edit.id;

          if (edit.notice === 'conflict') {
            const theirs =
              edit.theirs ?? (current ? baseOf(current) : edit.base);
            const diffs = diffRowsFor(edit, theirs);

            return (
              <Paper
                key={edit.id}
                variant="outlined"
                sx={{ p: 1.5, borderColor: hairline }}
              >
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1,
                    mb: diffs.length > 0 ? 1 : 0,
                  }}
                >
                  <Box>
                    <Typography
                      variant="subtitle2"
                      fontWeight={700}
                      sx={{ fontSize: 16 }}
                    >
                      {title}
                    </Typography>
                    <Typography
                      variant="caption"
                      color="warning.dark"
                      sx={{ fontSize: 15, fontWeight: 700 }}
                    >
                      {t('priceSheetConflict')}
                    </Typography>
                  </Box>
                  <Box sx={{ display: 'flex', gap: 1, flexShrink: 0 }}>
                    <Button
                      size="small"
                      variant="contained"
                      onClick={() => onKeepMine(edit.id)}
                      sx={{
                        textTransform: 'none',
                        fontSize: 15,
                        fontWeight: 700,
                        bgcolor: navy,
                        '&:hover': { bgcolor: '#1A1258' },
                      }}
                    >
                      {t('priceSheetMine')}
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => onKeepTheirs(edit.id)}
                      sx={{
                        textTransform: 'none',
                        fontSize: 15,
                        fontWeight: 700,
                      }}
                    >
                      {t('priceSheetTheirs')}
                    </Button>
                  </Box>
                </Box>

                {diffs.length > 0 && (
                  <Table
                    size="small"
                    sx={{
                      '& .MuiTableCell-root': { fontSize: 15, fontWeight: 700 },
                    }}
                  >
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ color: muted, py: 0.5 }} />
                        <TableCell sx={{ fontWeight: 700, py: 0.5 }}>
                          {t('priceSheetMine')}
                        </TableCell>
                        <TableCell sx={{ fontWeight: 700, py: 0.5 }}>
                          {t('priceSheetTheirs')}
                        </TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {diffs.map((diff) => (
                        <TableRow key={diff.key}>
                          <TableCell sx={{ color: muted, py: 0.5 }}>
                            {diff.label}
                          </TableCell>
                          <TableCell sx={{ fontWeight: 700, py: 0.5 }}>
                            {diff.mine}
                          </TableCell>
                          <TableCell sx={{ py: 0.5 }}>{diff.theirs}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </Paper>
            );
          }

          let messageKey = 'priceSheetMissing';
          if (edit.notice === 'repriced') {
            messageKey = 'priceSheetRepriced';
          } else if (edit.notice === 'saleInvalid') {
            messageKey = 'salePriceInvalid';
          } else if (edit.notice === 'choiceGone') {
            messageKey = 'priceSheetChoiceGone';
          }

          return (
            <Paper
              key={edit.id}
              variant="outlined"
              sx={{
                p: 1.5,
                borderColor: hairline,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 1.5,
              }}
            >
              <Box>
                <Typography
                  variant="subtitle2"
                  fontWeight={700}
                  sx={{ fontSize: 16 }}
                >
                  {title}
                </Typography>
                <Typography
                  variant="body2"
                  color={
                    edit.notice === 'repriced' ? 'text.secondary' : 'error.main'
                  }
                  sx={{ fontSize: 15, fontWeight: 700 }}
                >
                  {t(messageKey)}
                </Typography>
              </Box>
              <Button
                size="small"
                variant="outlined"
                color={edit.notice === 'missing' ? 'error' : 'inherit'}
                onClick={() => onDiscard([edit.id])}
                sx={{
                  textTransform: 'none',
                  flexShrink: 0,
                  fontSize: 15,
                  fontWeight: 700,
                }}
              >
                {t('discard')}
              </Button>
            </Paper>
          );
        })}
      </DialogContent>
      <DialogActions>
        <Button
          onClick={onClose}
          sx={{ textTransform: 'none', fontSize: 15, fontWeight: 700 }}
        >
          {t('close')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
