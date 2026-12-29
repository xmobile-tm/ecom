import { priceSheetRowLimitError } from '@/lib/priceSheetPlan';
import {
  buildBrandPriceSections,
  buildPriceListBlob,
  buildPriceSections,
  priceListFileName,
  toggleAllBrands,
  toggleAllCategories,
  type PriceListColumns,
} from '@/pages/admin/prices/priceList/lib';
import {
  PriceSelectionFields,
  usePriceSelection,
} from '@/pages/admin/prices/priceList/PriceSelection';
import { hairline, navy } from '@/styles/theme';
import DownloadIcon from '@mui/icons-material/Download';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Divider,
  FormControlLabel,
  FormGroup,
  Portal,
  Snackbar,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { formatSavedTime } from './formatSavedTime';
import type { SheetEdits } from './types';
import { useDownloadData, type SessionDownloadData } from './useDownloadData';

export interface ExportActions {
  download(): Promise<void>;
  mail(): Promise<void>;
}

export interface DownloadPanelProps {
  unsaved: boolean;
  online: boolean;
  version: number;
  edits?: SheetEdits;
  sessionData?: SessionDownloadData;
  sessionRejected?: boolean;
  authChecking?: boolean;
  onUnauthorized?: () => void;
  suppressNeedsInternet?: boolean;
  actionsRef: React.MutableRefObject<ExportActions | null>;
  onReadyChange: (ready: boolean) => void;
}

interface SnackState {
  text: string;
  severity: 'success' | 'error' | 'info' | 'warning';
}

const DEFAULT_COLUMNS: PriceListColumns = {
  manat: true,
  usd: true,
  oldManat: true,
  rate: true,
  rateTable: true,
};

const LABEL_SX = {
  fontSize: 15,
  fontWeight: 600,
  lineHeight: 1.35,
};

export default function DownloadPanel({
  unsaved,
  online,
  version,
  edits,
  sessionData,
  sessionRejected = false,
  authChecking = false,
  onUnauthorized,
  suppressNeedsInternet = false,
  actionsRef,
  onReadyChange,
}: DownloadPanelProps) {
  const t = useTranslations();
  const router = useRouter();
  const locale = router.locale ?? 'tk';

  const [columns, setColumns] = useState<PriceListColumns>(DEFAULT_COLUMNS);
  const [includeOutOfStock, setIncludeOutOfStock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [snack, setSnack] = useState<SnackState | null>(null);

  const runningRef = useRef(false);
  const tRef = useRef(t);
  tRef.current = t;

  const showSnack = useCallback(
    (text: string, severity: SnackState['severity']) => {
      setSnack({ text, severity });
    },
    [],
  );

  const handleDataError = useCallback(
    (messageKey: string) => {
      showSnack(tRef.current(messageKey), 'error');
    },
    [showSnack],
  );

  const {
    allPrices,
    rates,
    brands,
    brandPriceIds,
    categories,
    loading,
    failed,
    usingSaved,
    savedAt,
    needsInternet,
    sessionRejected: isSessionRejected,
    showTryAgain,
    retry,
    verifyOwner,
  } = useDownloadData({
    online,
    version,
    edits,
    sessionData,
    sessionRejected,
    authChecking,
    onUnauthorized,
    onError: handleDataError,
  });

  const wantsIds =
    columns.manat && columns.usd && (columns.rate || columns.rateTable);

  const rawSelection = usePriceSelection({
    allPrices,
    brands,
    brandPriceIds,
    includeOutOfStock,
    uniquePrices: wantsIds,
  });

  const allCategoryIds = useMemo(
    () => toggleAllCategories(categories, []),
    [categories],
  );

  const allBrandIds = useMemo(() => toggleAllBrands(brands, []), [brands]);

  const nothingTicked =
    rawSelection.mode === 'brand'
      ? rawSelection.selectedBrands.length === 0
      : rawSelection.selectedCategories.length === 0;

  const sections = useMemo(() => {
    if (!nothingTicked) return rawSelection.sections;
    return rawSelection.mode === 'brand'
      ? buildBrandPriceSections(allPrices, brands, allBrandIds, brandPriceIds, {
          includeOutOfStock,
          uniquePrices: wantsIds,
        })
      : buildPriceSections(allPrices, categories, allCategoryIds, locale, {
          includeOutOfStock,
        });
  }, [
    nothingTicked,
    rawSelection.sections,
    rawSelection.mode,
    allPrices,
    brands,
    allBrandIds,
    brandPriceIds,
    includeOutOfStock,
    wantsIds,
    categories,
    allCategoryIds,
    locale,
  ]);

  const priceCount = useMemo(
    () => sections.reduce((total, section) => total + section.prices.length, 0),
    [sections],
  );

  const selection = useMemo(
    () => ({
      ...rawSelection,
      sections,
      priceCount,
    }),
    [rawSelection, sections, priceCount],
  );

  const rowLimitError = wantsIds
    ? priceSheetRowLimitError(priceCount)
    : undefined;
  const withIds = wantsIds && rowLimitError == null;

  const ready =
    !loading &&
    !failed &&
    !needsInternet &&
    allPrices.length > 0 &&
    rates.length > 0;
  const onReadyChangeRef = useRef(onReadyChange);
  onReadyChangeRef.current = onReadyChange;

  useEffect(() => {
    onReadyChangeRef.current(ready);
  }, [ready]);

  useEffect(
    () => () => {
      onReadyChangeRef.current(false);
    },
    [],
  );

  const blockedReason = useMemo(() => {
    if (usingSaved || isSessionRejected) return null;
    if (needsInternet) return t('priceSheetNeedsInternet');
    if (unsaved) return t('priceSheetSaveFirst');
    return null;
  }, [usingSaved, isSessionRejected, needsInternet, unsaved, t]);

  const runDownload = useCallback(async (): Promise<string | null> => {
    try {
      const blob = await buildPriceListBlob(
        sections,
        rates,
        t('prices').toLocaleUpperCase(router.locale),
        {
          columns,
          withIds,
          soldOutLabel: includeOutOfStock
            ? t('outOfStock').toLocaleLowerCase(router.locale)
            : undefined,
        },
      );
      const fileName = priceListFileName(selection.fileName);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      return fileName;
    } catch (error) {
      console.error(error);
      showSnack(t('downloadPricesError'), 'error');
      return null;
    }
  }, [
    sections,
    rates,
    t,
    router.locale,
    columns,
    withIds,
    includeOutOfStock,
    selection.fileName,
    showSnack,
  ]);

  const handleDownload = useCallback(async () => {
    if (!verifyOwner()) return;
    if (blockedReason != null) {
      showSnack(blockedReason, 'warning');
      return;
    }
    if (!ready || priceCount === 0) return;
    if (runningRef.current) return;

    runningRef.current = true;
    setBusy(true);
    try {
      await runDownload();
    } finally {
      runningRef.current = false;
      setBusy(false);
    }
  }, [verifyOwner, blockedReason, showSnack, ready, priceCount, runDownload]);

  const handleMail = useCallback(async () => {
    if (!verifyOwner()) return;
    if (blockedReason != null) {
      showSnack(blockedReason, 'warning');
      return;
    }
    if (!ready || priceCount === 0) return;
    if (runningRef.current) return;

    runningRef.current = true;
    setBusy(true);
    try {
      const fileName = await runDownload();
      if (fileName == null) return;
      const body = t('priceSheetMailBody', { file: fileName });
      window.location.assign(
        `mailto:?subject=${encodeURIComponent(fileName)}&body=${encodeURIComponent(body)}`,
      );
      showSnack(t('priceSheetAttachFile', { file: fileName }), 'info');
    } finally {
      runningRef.current = false;
      setBusy(false);
    }
  }, [
    verifyOwner,
    blockedReason,
    showSnack,
    ready,
    priceCount,
    runDownload,
    t,
  ]);

  const downloadRef = useRef(handleDownload);
  downloadRef.current = handleDownload;
  const mailRef = useRef(handleMail);
  mailRef.current = handleMail;

  useEffect(() => {
    actionsRef.current = {
      download: () => downloadRef.current(),
      mail: () => mailRef.current(),
    };
    return () => {
      actionsRef.current = null;
    };
  }, [actionsRef]);

  const toggleColumn = (key: keyof PriceListColumns) => {
    setColumns((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const buttonsDisabled =
    busy || blockedReason != null || !ready || priceCount === 0;

  return (
    <Box
      sx={{
        width: '100%',
        minWidth: 0,
        boxSizing: 'border-box',
        p: 1.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 1.5,
        overflowY: 'auto',
      }}
    >
      {usingSaved && savedAt != null && (
        <Typography sx={{ ...LABEL_SX, color: 'text.secondary' }}>
          {t('priceSheetUpdatedAt', { time: formatSavedTime(savedAt) })}
        </Typography>
      )}

      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 1.5,
          '& .MuiTypography-root': LABEL_SX,
          '& .MuiToggleButtonGroup-root': { width: '100%' },
          '& .MuiToggleButton-root': {
            flex: 1,
            fontSize: 15,
            fontWeight: 600,
            px: 1,
            lineHeight: 1.2,
          },
          '& .MuiInputBase-root, & .MuiInputBase-input, & .MuiSelect-select, & .MuiInputLabel-root':
            {
              fontSize: 15,
              fontWeight: 600,
            },
          '& input::placeholder': {
            fontSize: 15,
            fontWeight: 600,
          },
        }}
      >
        <PriceSelectionFields selection={selection} />
      </Box>

      <Divider sx={{ borderColor: hairline }} />

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
        <Typography sx={{ ...LABEL_SX, color: navy, mb: 0.5 }}>
          {t('priceSheetColumns')}
        </Typography>
        <FormGroup>
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={columns.manat}
                onChange={() => toggleColumn('manat')}
              />
            }
            label={
              <Typography component="span" sx={LABEL_SX}>
                TMT
              </Typography>
            }
          />
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={columns.usd}
                onChange={() => toggleColumn('usd')}
              />
            }
            label={
              <Typography component="span" sx={LABEL_SX}>
                USD
              </Typography>
            }
          />
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={columns.oldManat}
                onChange={() => toggleColumn('oldManat')}
              />
            }
            label={
              <Typography component="span" sx={LABEL_SX}>
                {t('priceSheetOldManat')}
              </Typography>
            }
          />
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={columns.rate}
                onChange={() => toggleColumn('rate')}
              />
            }
            label={
              <Typography component="span" sx={LABEL_SX}>
                {t('rate')}
              </Typography>
            }
          />
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={columns.rateTable}
                onChange={() => toggleColumn('rateTable')}
              />
            }
            label={
              <Typography component="span" sx={LABEL_SX}>
                {t('priceSheetRateTable')}
              </Typography>
            }
          />
        </FormGroup>

        <Divider sx={{ borderColor: hairline, my: 0.75 }} />

        <FormControlLabel
          control={
            <Checkbox
              size="small"
              checked={includeOutOfStock}
              onChange={(event) => setIncludeOutOfStock(event.target.checked)}
            />
          }
          label={
            <Typography component="span" sx={LABEL_SX}>
              {t('priceSheetIncludeOutOfStock')}
            </Typography>
          }
        />
      </Box>

      {!withIds && (
        <Alert
          severity="warning"
          sx={{
            py: 0.5,
            px: 1,
            '& .MuiAlert-message': LABEL_SX,
          }}
        >
          {t('priceSheetNoReupload')}
        </Alert>
      )}

      {blockedReason != null && !(suppressNeedsInternet && needsInternet) && (
        <Typography sx={{ ...LABEL_SX, color: 'warning.dark' }}>
          {blockedReason}
        </Typography>
      )}

      {showTryAgain && (
        <Button
          size="small"
          variant="outlined"
          fullWidth
          onClick={retry}
          sx={{
            textTransform: 'none',
            fontSize: 15,
            fontWeight: 600,
          }}
        >
          {t('priceSheetTryAgain')}
        </Button>
      )}

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Button
          variant="contained"
          fullWidth
          disabled={buttonsDisabled}
          startIcon={<DownloadIcon />}
          onClick={handleDownload}
          sx={{
            textTransform: 'none',
            fontSize: 15,
            fontWeight: 600,
            bgcolor: navy,
            '&:hover': { bgcolor: '#1A1258' },
          }}
        >
          {t('priceSheetDownload')}
        </Button>
        <Button
          variant="outlined"
          fullWidth
          disabled={buttonsDisabled}
          startIcon={<MailOutlineIcon />}
          onClick={handleMail}
          sx={{
            textTransform: 'none',
            fontSize: 15,
            fontWeight: 600,
            color: navy,
            borderColor: navy,
            '&:hover': { borderColor: '#1A1258' },
          }}
        >
          {t('priceSheetSendMail')}
        </Button>
      </Box>

      <Portal>
        <Snackbar
          open={snack != null}
          autoHideDuration={6000}
          onClose={(_, reason) => {
            if (reason === 'clickaway') return;
            setSnack(null);
          }}
        >
          {snack != null ? (
            <Alert
              onClose={() => setSnack(null)}
              severity={snack.severity}
              variant="filled"
              sx={{ width: '100%', fontSize: 15, fontWeight: 600 }}
            >
              {snack.text}
            </Alert>
          ) : undefined}
        </Snackbar>
      </Portal>
    </Box>
  );
}
