import type {
  PriceBulkApplied,
  PriceBulkBody,
  PriceBulkPreview,
} from '@/pages/api/prices/bulk.page';
import {
  priceSheetRowLimitError,
  type PriceSheetError,
  type PriceSheetErrorCode,
} from '@/lib/priceSheetPlan';
import WaitingSuggestionsNote from '@/pages/components/admin/approvals/WaitingSuggestionsNote';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import {
  HELPER_REFUSAL_MESSAGE_KEY,
  isHelperRefusal,
  isSentForApproval,
} from '@/pages/lib/helperRefusal';
import { serverMessageKey } from '@/pages/lib/serverMessageKey';
import { SnackbarProps } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import PriceReview from '@/pages/admin/prices/bulkUpload/PriceReview';
import {
  NOT_A_PRICE_SHEET,
  parsePriceSheet,
  type ParsedPriceRow,
} from '@/pages/admin/prices/bulkUpload/priceSheet';
import UploadIcon from '@mui/icons-material/Upload';
import {
  Alert,
  Box,
  Button,
  Snackbar,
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
import { useMemo, useRef, useState } from 'react';

const ERROR_MESSAGE_KEYS: Record<PriceSheetErrorCode, string> = {
  unknownPrice: 'priceBulkErrorUnknownPrice',
  duplicatePrice: 'priceBulkErrorDuplicatePrice',
  missingUsd: 'priceBulkErrorMissingUsd',
  invalidUsd: 'priceBulkErrorInvalidUsd',
  invalidTmt: 'priceBulkErrorInvalidTmt',
  noRate: 'priceBulkErrorNoRate',
  stale: 'priceBulkErrorStale',
  tooManyChanges: 'priceBulkErrorTooManyChanges',
  tooManyRows: 'priceBulkErrorTooManyRows',
};

/**
 * Upload an edited price-list sheet, review every change, and apply.
 */
export default function PricesBulkTab({
  onApplied,
}: {
  onApplied?: () => void;
}) {
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const t = useTranslations();
  const { accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<ParsedPriceRow[]>();
  const [preview, setPreview] = useState<PriceBulkPreview>();
  const [errors, setErrors] = useState<PriceSheetError[]>([]);
  const [updatedCount, setUpdatedCount] = useState<number>();
  // The file of a Helper's refused upload, so it does not just vanish.
  const [refusedFile, setRefusedFile] = useState<string>();
  const [sentForApproval, setSentForApproval] = useState(false);
  const [snackbarOpen, setSnackbarOpen] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState<SnackbarProps>();

  const showSnackbar = (message: string, severity: 'success' | 'error') => {
    setSnackbarOpen(true);
    setSnackbarMessage({ message, severity });
  };

  const sectionByRow = useMemo(
    () => new Map((rows ?? []).map((row) => [row.row, row.section])),
    [rows],
  );

  const clearReview = () => {
    setRows(undefined);
    setPreview(undefined);
  };

  const postRows = <T,>(body: PriceBulkBody) =>
    fetchWithCreds<T>({
      accessToken,
      path: '/api/prices/bulk',
      method: 'POST',
      body,
    });

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // allow re-selecting the same file later
    event.target.value = '';
    if (file == null) return;

    setLoading(true);
    clearReview();
    setErrors([]);
    setUpdatedCount(undefined);
    setRefusedFile(undefined);
    setSentForApproval(false);
    try {
      let parsed: ParsedPriceRow[];
      try {
        ({ rows: parsed } = await parsePriceSheet(await file.arrayBuffer()));
      } catch (error) {
        if ((error as Error).message !== NOT_A_PRICE_SHEET) {
          console.error(error);
        }
        showSnackbar('priceSheetInvalid', 'error');
        return;
      }
      if (parsed.length === 0) {
        showSnackbar('bulkEditNothingToChange', 'success');
        return;
      }
      const limitError = priceSheetRowLimitError(parsed.length);
      if (limitError != null) {
        setErrors([limitError]);
        showSnackbar('bulkEditErrors', 'error');
        return;
      }

      // Dry run first: preview the diff, write nothing yet.
      const response = await postRows<PriceBulkPreview>({
        dryRun: true,
        rows: parsed.map(({ row, id, usd, tmt }) => ({ row, id, usd, tmt })),
      });
      // The admin layout's snackbar says why.
      if (isHelperRefusal(response)) {
        setRefusedFile(file.name);
        return;
      }
      const { success, data, message } = response;
      if (!success || data == null) {
        showSnackbar(serverMessageKey(message) ?? 'uploadPricesError', 'error');
        return;
      }
      // Any error blocks everything — show them, never offer to apply.
      if (data.errors.length > 0) {
        setErrors(data.errors);
        showSnackbar('bulkEditErrors', 'error');
        return;
      }
      if (data.changes.length === 0) {
        showSnackbar('bulkEditNothingToChange', 'success');
        return;
      }
      setRows(parsed);
      setPreview(data);
    } catch (error) {
      console.error(error);
      showSnackbar('uploadPricesError', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleApply = async () => {
    if (rows == null || preview == null) return;
    setLoading(true);
    try {
      const response = await postRows<PriceBulkApplied>({
        dryRun: false,
        rows: rows.map(({ row, id, usd, tmt }) => ({ row, id, usd, tmt })),
        expected: preview.changes.map(({ id, from }) => ({ id, ...from })),
      });
      // A Helper's sheet now waits for approval: nothing left to review.
      if (isSentForApproval(response)) {
        clearReview();
        setSentForApproval(true);
        return;
      }
      // The reviewed changes stay on screen.
      if (isHelperRefusal(response)) return;
      const { success, data, message } = response;
      if (!success || data == null) {
        showSnackbar(serverMessageKey(message) ?? 'uploadPricesError', 'error');
        return;
      }
      clearReview();
      if (data.errors.length > 0) {
        setErrors(data.errors);
        showSnackbar('bulkEditErrors', 'error');
        return;
      }
      setUpdatedCount(data.updatedCount);
      showSnackbar('success', 'success');
      onApplied?.();
    } catch (error) {
      console.error(error);
      showSnackbar('uploadPricesError', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Alert severity="info" sx={{ maxWidth: 720 }}>
          {t('bulkPricesHint')}
        </Alert>

        {/* Price changes still waiting, a Helper's sheet included. */}
        <WaitingSuggestionsNote
          itemType="price"
          ids="all"
          refreshKey={updatedCount}
          sx={{ maxWidth: 720 }}
        />

        <Box className="flex flex-row gap-2 flex-wrap">
          <Button
            variant="contained"
            disabled={loading}
            startIcon={<UploadIcon />}
            sx={{
              textTransform: 'none',
              fontSize: isMdUp ? 18 : 16,
              fontWeight: 700,
              height: isMdUp ? 52 : 42,
            }}
            onClick={() => fileInputRef.current?.click()}
          >
            {t('uploadPrices')}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx"
            hidden
            onChange={handleUpload}
          />
        </Box>

        {refusedFile != null && (
          <Alert
            severity="warning"
            sx={{ maxWidth: 720, wordBreak: 'break-word' }}
          >
            <Typography fontWeight={600} fontSize={14}>
              {refusedFile}
            </Typography>
            {t(HELPER_REFUSAL_MESSAGE_KEY)}
          </Alert>
        )}

        {sentForApproval && (
          <Alert severity="info" sx={{ maxWidth: 720 }}>
            {t('helperSentForApproval')}
          </Alert>
        )}

        {updatedCount != null && (
          <Typography fontWeight={700} fontSize={isMdUp ? 18 : 16}>
            {t('priceBulkUpdated', { count: updatedCount })}
          </Typography>
        )}

        {errors.length > 0 && (
          <Box className="flex flex-col gap-2">
            <Typography color="error" fontWeight={700} fontSize={16}>
              {t('bulkEditFixErrors')}
            </Typography>
            <Table size="small">
              <TableHead>
                <TableRow>
                  {['row', 'name', 'errorMessage'].map((header) => (
                    <TableCell key={header}>
                      <Typography fontWeight={600}>{t(header)}</Typography>
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {errors.map((error, index) => (
                  <TableRow key={index}>
                    <TableCell>{error.row > 0 ? error.row : '—'}</TableCell>
                    <TableCell>{error.name ?? '—'}</TableCell>
                    <TableCell>
                      {t(ERROR_MESSAGE_KEYS[error.code], {
                        value: error.value ?? '',
                      })}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}

        {preview != null && (
          <PriceReview
            preview={preview}
            sectionByRow={sectionByRow}
            loading={loading}
            onApply={handleApply}
            onCancel={clearReview}
          />
        )}
      </Box>

      <Snackbar
        open={snackbarOpen}
        autoHideDuration={6000}
        onClose={(_, reason) => {
          if (reason === 'clickaway') {
            return;
          }
          setSnackbarOpen(false);
        }}
      >
        <Alert
          onClose={() => setSnackbarOpen(false)}
          severity={snackbarMessage?.severity}
          variant="filled"
          sx={{ width: '100%' }}
        >
          {snackbarMessage?.message && t(snackbarMessage.message)}
        </Alert>
      </Snackbar>
    </>
  );
}
