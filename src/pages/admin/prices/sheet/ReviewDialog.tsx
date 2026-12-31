import { navy } from '@/styles/theme';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';

import type { ReviewReason } from './edits';
import type { SheetEdits, SheetPrice } from './types';

export interface ReviewDialogProps {
  open: boolean;
  reasons: ReviewReason[];
  pricesById: Map<string, SheetPrice>;
  edits: SheetEdits;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function ReviewDialog({
  open,
  reasons,
  pricesById,
  edits,
  onCancel,
  onConfirm,
}: ReviewDialogProps) {
  const t = useTranslations();

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontSize: 18, fontWeight: 600 }}>
        {t('priceSheetReviewTitle')}
      </DialogTitle>
      <DialogContent dividers sx={{ p: 0 }}>
        <TableContainer>
          <Table
            size="small"
            sx={{
              '& .MuiTableCell-root': { fontSize: 15, fontWeight: 600 },
            }}
          >
            <TableHead>
              <TableRow>
                <TableCell>{t('priceColumnName')}</TableCell>
                <TableCell align="right">MANAT</TableCell>
                <TableCell align="right">USD</TableCell>
                <TableCell align="right">{t('priceColumnDisplay')}</TableCell>
                <TableCell align="right">{t('salePrice')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {reasons.map((reason) => {
                const name =
                  edits[reason.id]?.patch.name ??
                  pricesById.get(reason.id)?.name ??
                  reason.id;
                return (
                  <TableRow key={reason.id}>
                    <TableCell>
                      <Typography
                        variant="body2"
                        fontWeight={600}
                        sx={{ fontSize: 15 }}
                      >
                        {name}
                      </Typography>
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        whiteSpace: 'nowrap',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {reason.fromTmt} → <strong>{reason.toTmt}</strong>
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        whiteSpace: 'nowrap',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {reason.fromUsd} → <strong>{reason.toUsd}</strong>
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        whiteSpace: 'nowrap',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {reason.fromShown} → <strong>{reason.toShown}</strong>
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        whiteSpace: 'nowrap',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {reason.fromSale != null || reason.toSale != null ? (
                        <>
                          {reason.fromSale ?? '—'} →{' '}
                          <strong>{reason.toSale ?? '—'}</strong>
                        </>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                        {reason.big && (
                          <Chip
                            size="small"
                            color="warning"
                            label={t('priceBulkBigChange')}
                            sx={{ height: 28, fontSize: 15, fontWeight: 600 }}
                          />
                        )}
                        {reason.saleEnds && (
                          <Chip
                            size="small"
                            color="error"
                            label={t('priceSheetSaleEnds')}
                            sx={{ height: 28, fontSize: 15, fontWeight: 600 }}
                          />
                        )}
                      </Box>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </DialogContent>
      <DialogActions>
        <Button
          autoFocus
          onClick={onCancel}
          sx={{ textTransform: 'none', fontSize: 15, fontWeight: 600 }}
        >
          {t('cancel')}
        </Button>
        <Button
          variant="contained"
          onClick={onConfirm}
          sx={{
            textTransform: 'none',
            fontSize: 15,
            fontWeight: 600,
            bgcolor: navy,
            '&:hover': { bgcolor: '#1A1258' },
          }}
        >
          {t('priceSheetSaveAll')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
