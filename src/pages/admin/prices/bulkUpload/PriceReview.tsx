import type {
  PriceBulkChange,
  PriceBulkPreview,
} from '@/pages/api/prices/bulk.page';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import {
  alpha,
  Alert,
  Box,
  Button,
  Chip,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';

// Long lists repeat the buttons below the table, so nobody scrolls back up.
const BOTTOM_ACTIONS_FROM = 8;

const percentChange = (from: string, to: string): number | null => {
  const before = Number(from);
  const after = Number(to);
  if (!Number.isFinite(before) || before <= 0 || !Number.isFinite(after)) {
    return null;
  }
  return Math.round(((after - before) / before) * 100);
};

function Amount({ from, to }: { from: string; to: string }) {
  if (Number(from) === Number(to)) {
    return (
      <Typography fontSize={14} color="text.secondary">
        {to}
      </Typography>
    );
  }
  return (
    <Box className="flex flex-row items-center gap-1 flex-wrap">
      <Typography
        fontSize={14}
        color="text.secondary"
        sx={{ textDecoration: 'line-through' }}
      >
        {from}
      </Typography>
      <ArrowForwardIcon sx={{ fontSize: 14 }} color="action" />
      <Typography fontSize={14} fontWeight={700}>
        {to}
      </Typography>
    </Box>
  );
}

interface ReviewSection {
  label: string;
  changes: PriceBulkChange[];
}

/**
 * What the upload would change, grouped under the same banners as the sheet,
 * with Cancel / Apply. Big moves and sales that would stop showing are
 * highlighted but never block Apply: they are often intended.
 */
export default function PriceReview({
  preview,
  sectionByRow,
  loading,
  onApply,
  onCancel,
}: {
  preview: PriceBulkPreview;
  sectionByRow: Map<number, string>;
  loading: boolean;
  onApply: () => void;
  onCancel: () => void;
}) {
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const t = useTranslations();
  const { changes, unchangedCount } = preview;
  const bigChangeCount = changes.filter((change) => change.bigChange).length;

  const sections = useMemo(() => {
    const byLabel = new Map<string, PriceBulkChange[]>();
    [...changes]
      .sort((a, b) => a.row - b.row)
      .forEach((change) => {
        const label = sectionByRow.get(change.row) ?? '';
        if (!byLabel.has(label)) byLabel.set(label, []);
        byLabel.get(label)!.push(change);
      });
    return [...byLabel.entries()].map(
      ([label, sectionChanges]): ReviewSection => ({
        label,
        changes: sectionChanges,
      }),
    );
  }, [changes, sectionByRow]);

  const actions = (
    <Box className="flex flex-row gap-2">
      <Button
        onClick={onCancel}
        disabled={loading}
        sx={{ textTransform: 'none' }}
      >
        {t('cancel')}
      </Button>
      <Button
        variant="contained"
        onClick={onApply}
        disabled={loading}
        sx={{ textTransform: 'none' }}
      >
        {t('priceBulkApply', { count: changes.length })}
      </Button>
    </Box>
  );

  return (
    <Box className="flex flex-col gap-3">
      <Box className="flex flex-row items-center gap-2 flex-wrap">
        <Box className="flex flex-col">
          <Typography fontWeight={600} fontSize={isMdUp ? 18 : 16}>
            {t('priceBulkReviewTitle', { count: changes.length })}
          </Typography>
          {unchangedCount > 0 && (
            <Typography fontSize={14} color="text.secondary">
              {t('priceBulkUnchanged', { count: unchangedCount })}
            </Typography>
          )}
        </Box>
        <Box className="ml-auto">{actions}</Box>
      </Box>
      <Typography>{t('bulkEditReviewNote')}</Typography>
      {bigChangeCount > 0 && (
        <Alert severity="warning">
          {t('priceBulkBigChanges', { count: bigChangeCount })}
        </Alert>
      )}

      {sections.map((section) => (
        <Box
          key={section.label}
          sx={{
            border: 1,
            borderColor: 'divider',
            borderRadius: 1,
            p: isMdUp ? 2 : 1,
          }}
        >
          {section.label !== '' && (
            <Typography fontWeight={600} sx={{ mb: 1 }}>
              {section.label}
            </Typography>
          )}
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>
                  <Typography fontWeight={600} fontSize={14}>
                    {t('name')}
                  </Typography>
                </TableCell>
                <TableCell>
                  <Typography fontWeight={600} fontSize={14}>
                    USD
                  </Typography>
                </TableCell>
                <TableCell>
                  <Typography fontWeight={600} fontSize={14}>
                    MANAT
                  </Typography>
                </TableCell>
                {isMdUp && (
                  <TableCell align="right">
                    <Typography fontWeight={600} fontSize={14}>
                      %
                    </Typography>
                  </TableCell>
                )}
              </TableRow>
            </TableHead>
            <TableBody>
              {section.changes.map((change) => {
                const percent = percentChange(change.from.tmt, change.to.tmt);
                return (
                  <TableRow
                    key={change.id}
                    sx={
                      change.bigChange
                        ? {
                            backgroundColor: alpha(
                              theme.palette.warning.main,
                              0.08,
                            ),
                          }
                        : undefined
                    }
                  >
                    <TableCell>
                      <Typography fontSize={14}>{change.name}</Typography>
                      {(change.bigChange || change.saleEnds) && (
                        <Box className="flex flex-row gap-1 flex-wrap mt-1">
                          {change.bigChange && (
                            <Chip
                              size="small"
                              color="warning"
                              variant="outlined"
                              label={t('priceBulkBigChange')}
                            />
                          )}
                          {change.saleEnds && (
                            <Chip
                              size="small"
                              color="info"
                              variant="outlined"
                              label={t('priceBulkSaleEnds')}
                            />
                          )}
                        </Box>
                      )}
                    </TableCell>
                    <TableCell>
                      <Amount from={change.from.usd} to={change.to.usd} />
                    </TableCell>
                    <TableCell>
                      <Amount from={change.from.tmt} to={change.to.tmt} />
                    </TableCell>
                    {isMdUp && (
                      <TableCell align="right">
                        <Typography
                          fontSize={14}
                          color={
                            change.bigChange ? 'warning.main' : 'text.secondary'
                          }
                        >
                          {percent == null || percent === 0
                            ? '—'
                            : `${percent > 0 ? '+' : ''}${percent}%`}
                        </Typography>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Box>
      ))}

      {changes.length >= BOTTOM_ACTIONS_FROM && (
        <Box className="flex flex-row justify-end">{actions}</Box>
      )}
    </Box>
  );
}
