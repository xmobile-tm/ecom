/* eslint-disable no-continue, no-restricted-syntax */
import { flattenCategories } from '@/pages/product/components/categoryOptions';
import {
  fill,
  fontClassName,
  hairline,
  muted,
  navy,
  onlineGreen,
} from '@/styles/theme';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Paper,
  Snackbar,
  Table,
  TableBody,
  TableCell,
  TableRow,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import AttentionDialog from './AttentionDialog';
import { applyPatch, reviewReasons, type ReviewReason } from './edits';
import FindBar from './FindBar';
import { cellText, COLUMNS, toChange, type SheetColumnId } from './gridModel';
import PickMenu, { type PickAnchor } from './PickMenu';
import ReviewDialog from './ReviewDialog';
import {
  buildRows,
  findCells,
  replaceText,
  type RowFilter,
  type SheetRow,
} from './rows';
import SheetGrid, { type SheetGridHandle } from './SheetGrid';
import SheetNotice from './SheetNotice';
import SheetToolbar from './SheetToolbar';
import type { CellChange, SheetEdits } from './types';
import { useSheetSession } from './useSheetSession';

const EMPTY_FILTER: RowFilter = {
  text: '',
  categoryId: '',
  only: '',
  rateId: null,
};

const EMPTY_EDITS: SheetEdits = {};

const FIND_COL_IDS: readonly SheetColumnId[] = [
  'name',
  'tmt',
  'usd',
  'display',
  'sale',
];

interface SnackState {
  text: string;
  severity: 'success' | 'error' | 'info' | 'warning';
}

interface PickState {
  field: 'rate' | 'category';
  ids: string[];
  anchor: PickAnchor;
}

interface SelectionInfo {
  ids: string[];
  count: number;
  sum: number | null;
}

export function formatSavedTime(
  timestamp: number,
  now: Date = new Date(),
): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isToday) {
    return `${hh}:${mm}`;
  }
  const dd = String(date.getDate()).padStart(2, '0');
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${dd}.${mo}.${yyyy} ${hh}:${mm}`;
}

function formatSum(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  const sign = rounded < 0 ? '-' : '';
  const absStr = String(Math.abs(rounded));
  const dot = absStr.indexOf('.');
  const intPart = dot === -1 ? absStr : absStr.slice(0, dot);
  const fracPart = dot === -1 ? '' : absStr.slice(dot);
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${grouped}${fracPart}`;
}

export default function PriceSheet() {
  const t = useTranslations();
  const router = useRouter();
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down('md'));
  const locale = router.locale || 'ru';

  const session = useSheetSession();
  const {
    status,
    prices,
    pricesById,
    rates,
    categories,
    edits,
    savedAt,
    online,
    saving,
    queuedCount,
    storageFailed,
    needsSignIn,
    canUndo,
    canRedo,
    message,
    clearMessage,
    change,
    undo,
    redo,
    save,
    refresh,
    discardAll,
    discard,
    keepMine,
    keepTheirs,
  } = session;

  const gridRef = useRef<SheetGridHandle | null>(null);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);

  const [filter, setFilter] = useState<RowFilter>(EMPTY_FILTER);
  const deferredText = useDeferredValue(filter.text);

  const [findOpen, setFindOpen] = useState(false);
  const [findReplace, setFindReplace] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findReplacement, setFindReplacement] = useState('');
  const [matchIndex, setMatchIndex] = useState(0);

  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewList, setReviewList] = useState<ReviewReason[]>([]);
  const [attentionOpen, setAttentionOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [pickState, setPickState] = useState<PickState | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [snack, setSnack] = useState<SnackState | null>(null);
  const [selection, setSelection] = useState<SelectionInfo>({
    ids: [],
    count: 0,
    sum: null,
  });

  const routerRef = useRef(router);
  routerRef.current = router;
  const clearMessageRef = useRef(clearMessage);
  clearMessageRef.current = clearMessage;
  const queuedCountRef = useRef(queuedCount);
  queuedCountRef.current = queuedCount;
  const tRef = useRef(t);
  tRef.current = t;

  // Redirect when not signed in or not staff.
  useEffect(() => {
    if (status === 'signedOut') {
      routerRef.current.replace('/user/signin');
    } else if (status === 'denied') {
      routerRef.current.replace('/');
    }
  }, [status]);

  // Translate session messages into Snackbar notices or open AttentionDialog.
  useEffect(() => {
    if (message == null) return;
    const translate = tRef.current;
    if (message.key === 'needsAttention') {
      setAttentionOpen(true);
    } else if (message.key === 'saved') {
      setSnack({
        text: translate('priceSheetSaved', { count: message.count ?? 0 }),
        severity: 'success',
      });
    } else if (message.key === 'saveFailed') {
      setSnack({ text: translate('priceSheetSaveFailed'), severity: 'error' });
    } else if (message.key === 'queued') {
      setSnack({
        text: translate('priceSheetQueued', {
          count: message.count ?? Math.max(1, queuedCountRef.current),
        }),
        severity: 'info',
      });
    } else if (message.key === 'loadFailed') {
      setSnack({ text: translate('fetchPricesError'), severity: 'error' });
    }
    clearMessageRef.current();
  }, [message]);

  const flattenedCategories = useMemo(
    () => flattenCategories(categories, locale),
    [categories, locale],
  );

  const categoryNames = useMemo(
    () => new Map(flattenedCategories.map((c) => [c.id, c.name])),
    [flattenedCategories],
  );

  const labels = useMemo<Record<SheetColumnId, string>>(
    () => ({
      no: 'No',
      name: t('priceColumnName'),
      tmt: 'MANAT',
      usd: 'USD',
      tkm: 'TKM',
      rate: 'Kurs',
      display: t('priceColumnDisplay'),
      sale: t('salePrice'),
      category: t('category'),
      outOfStock: t('outOfStock'),
    }),
    [t],
  );

  const deferredFilter = useMemo<RowFilter>(
    () => ({
      text: deferredText,
      categoryId: filter.categoryId,
      only: filter.only,
      rateId: filter.rateId,
    }),
    [deferredText, filter.categoryId, filter.only, filter.rateId],
  );

  // Only depend on edits when an active filter reads edited values.
  const filterNeedsEdits =
    deferredFilter.only !== '' ||
    deferredFilter.rateId !== null ||
    deferredFilter.text.trim() !== '';
  const editsForRows = filterNeedsEdits ? edits : EMPTY_EDITS;
  const noCategoryTitle = t('noCategory');

  const rows = useMemo(
    () =>
      buildRows(
        prices,
        categories,
        locale,
        deferredFilter,
        editsForRows,
        noCategoryTitle,
      ),
    [prices, categories, locale, deferredFilter, editsForRows, noCategoryTitle],
  );

  const unsavedCount = useMemo(() => Object.keys(edits).length, [edits]);

  const attentionCount = useMemo(
    () => Object.values(edits).filter((edit) => edit.notice != null).length,
    [edits],
  );

  const editsToSend = useMemo<SheetEdits>(() => {
    const next: SheetEdits = {};
    for (const [id, edit] of Object.entries(edits)) {
      if (
        edit.notice === 'conflict' ||
        edit.notice === 'missing' ||
        edit.notice === 'saleInvalid' ||
        edit.notice === 'choiceGone'
      ) {
        continue;
      }
      next[id] = edit;
    }
    return next;
  }, [edits]);

  const editsNeedingReview = useMemo<SheetEdits>(() => {
    const next: SheetEdits = {};
    for (const [id, edit] of Object.entries(editsToSend)) {
      if (!edit.queued) next[id] = edit;
    }
    return next;
  }, [editsToSend]);

  const handleChange = useCallback(
    (changes: CellChange[]) => {
      if (changes.length === 0) return;
      const failed = change(changes);
      if (failed.length > 0) {
        setSnack({
          text: t('priceSheetSkipped', { count: failed.length }),
          severity: 'warning',
        });
      }
    },
    [change, t],
  );

  const handleInvalid = useCallback(
    (raw: string) => {
      setSnack({
        text: t('priceSheetBadValue', { value: raw }),
        severity: 'warning',
      });
    },
    [t],
  );

  const handleSaveRequest = useCallback(() => {
    if (Object.keys(editsToSend).length === 0) return;
    const reasons = reviewReasons(editsNeedingReview, pricesById);
    if (reasons.length > 0) {
      setReviewList(reasons);
      setReviewOpen(true);
      return;
    }
    save();
  }, [editsToSend, editsNeedingReview, pricesById, save]);

  const handleSaveRequestRef = useRef(handleSaveRequest);
  handleSaveRequestRef.current = handleSaveRequest;

  const handleConfirmReview = useCallback(() => {
    setReviewOpen(false);
    save();
  }, [save]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  const handlePick = useCallback(
    (field: 'rate' | 'category', ids: string[], anchor: PickAnchor) => {
      setPickState({ field, ids, anchor });
    },
    [],
  );

  const handlePickClose = useCallback(() => {
    setPickState(null);
    gridRef.current?.focus();
  }, []);

  // Find & Replace across searchable columns using un-separated raw numbers.
  const findColIndices = useMemo(
    () =>
      FIND_COL_IDS.map((id) =>
        COLUMNS.findIndex((col) => col.id === id),
      ).filter((idx) => idx >= 0),
    [],
  );

  const getSearchText = useCallback(
    (row: SheetRow, col: number): string => {
      if (row.kind !== 'price') return '';
      const colDef = COLUMNS[col];
      if (colDef == null) return '';
      const price = pricesById.get(row.id);
      if (price == null) return '';
      const patched = applyPatch(price, edits[row.id]);
      const text = cellText(patched, colDef.id, row.no, rates, categoryNames);
      return colDef.money ? text.replace(/,/g, '') : text;
    },
    [pricesById, edits, rates, categoryNames],
  );

  const matches = useMemo(() => {
    if (!findOpen || findQuery === '') return [];
    return findCells(rows, getSearchText, findColIndices, findQuery);
  }, [findOpen, findQuery, rows, getSearchText, findColIndices]);

  const activeMatchIndex =
    matches.length === 0 ? 0 : Math.min(matchIndex, matches.length - 1);

  const handleFindQueryChange = useCallback(
    (nextQuery: string) => {
      setFindQuery(nextQuery);
      setMatchIndex(0);
      if (nextQuery !== '') {
        const nextMatches = findCells(
          rows,
          getSearchText,
          findColIndices,
          nextQuery,
        );
        if (nextMatches.length > 0) {
          gridRef.current?.reveal(nextMatches[0].row, nextMatches[0].col);
        }
      }
    },
    [rows, getSearchText, findColIndices],
  );

  const handleFindNext = useCallback(() => {
    if (matches.length === 0) return;
    const next = (activeMatchIndex + 1) % matches.length;
    setMatchIndex(next);
    gridRef.current?.reveal(matches[next].row, matches[next].col);
  }, [matches, activeMatchIndex]);

  const handleFindPrev = useCallback(() => {
    if (matches.length === 0) return;
    const prev = (activeMatchIndex - 1 + matches.length) % matches.length;
    setMatchIndex(prev);
    gridRef.current?.reveal(matches[prev].row, matches[prev].col);
  }, [matches, activeMatchIndex]);

  const handleReplaceOne = useCallback(() => {
    if (matches.length === 0 || findQuery === '') return;
    const target = matches[activeMatchIndex];
    const row = rows[target.row];
    const colDef = COLUMNS[target.col];
    if (row == null || row.kind !== 'price' || colDef == null) return;

    const currentText = getSearchText(row, target.col);
    const nextText = replaceText(currentText, findQuery, findReplacement);
    if (nextText === currentText) {
      handleFindNext();
      return;
    }

    const nextChange = toChange(
      row.id,
      colDef.id,
      nextText,
      rates,
      categoryNames,
    );
    if (nextChange === 'invalid' || nextChange === null) {
      handleInvalid(nextText);
      return;
    }
    handleChange([nextChange]);
  }, [
    matches,
    activeMatchIndex,
    findQuery,
    findReplacement,
    rows,
    getSearchText,
    rates,
    categoryNames,
    handleFindNext,
    handleInvalid,
    handleChange,
  ]);

  const handleReplaceAll = useCallback(() => {
    if (matches.length === 0 || findQuery === '') return;
    const changes: CellChange[] = [];
    let skipped = 0;

    for (let i = 0; i < matches.length; i += 1) {
      const target = matches[i];
      const row = rows[target.row];
      const colDef = COLUMNS[target.col];
      if (row == null || row.kind !== 'price' || colDef == null) continue;

      const currentText = getSearchText(row, target.col);
      const nextText = replaceText(currentText, findQuery, findReplacement);
      if (nextText === currentText) continue;

      const nextChange = toChange(
        row.id,
        colDef.id,
        nextText,
        rates,
        categoryNames,
      );
      if (nextChange === 'invalid' || nextChange === null) {
        skipped += 1;
      } else {
        changes.push(nextChange);
      }
    }

    const failed = changes.length > 0 ? change(changes) : [];
    const totalSkipped = skipped + failed.length;
    if (totalSkipped > 0) {
      setSnack({
        text: t('priceSheetSkipped', { count: totalSkipped }),
        severity: 'warning',
      });
    }
  }, [
    matches,
    findQuery,
    findReplacement,
    rows,
    getSearchText,
    rates,
    categoryNames,
    change,
    t,
  ]);

  const handleCloseFind = useCallback(() => {
    setFindOpen(false);
    gridRef.current?.focus();
  }, []);

  const handleCloseAttention = useCallback(() => {
    setAttentionOpen(false);
  }, []);

  const handleSelectionChange = useCallback((next: SelectionInfo) => {
    setSelection((prev) => {
      if (
        prev.count === next.count &&
        prev.sum === next.sum &&
        prev.ids.length === next.ids.length &&
        prev.ids.every((id, i) => id === next.ids[i])
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const anyDialogOpen =
    reviewOpen || attentionOpen || discardOpen || pickState != null;

  // Window keyboard shortcuts using event.code for layout independence.
  useEffect(() => {
    if (status !== 'ready' || isPhone) return undefined;

    const onKeyDown = (event: KeyboardEvent) => {
      if (anyDialogOpen) return;

      const mod = (event.ctrlKey || event.metaKey) && !event.altKey;
      const active = document.activeElement;
      const isTextInput =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        (active instanceof HTMLElement && active.isContentEditable);
      const isGridEditor =
        isTextInput &&
        gridContainerRef.current != null &&
        gridContainerRef.current.contains(active);

      if (mod && event.code === 'KeyS') {
        event.preventDefault();
        if (isGridEditor && active instanceof HTMLElement) {
          active.blur();
          window.setTimeout(() => {
            handleSaveRequestRef.current();
          }, 0);
        } else {
          handleSaveRequestRef.current();
        }
        return;
      }

      if (mod && event.code === 'KeyZ' && !event.shiftKey) {
        if (isTextInput && !isGridEditor) return;
        event.preventDefault();
        undo();
        return;
      }

      if (
        mod &&
        (event.code === 'KeyY' || (event.code === 'KeyZ' && event.shiftKey))
      ) {
        if (isTextInput && !isGridEditor) return;
        event.preventDefault();
        redo();
        return;
      }

      if (mod && event.code === 'KeyF') {
        event.preventDefault();
        setFindReplace(false);
        setFindOpen(true);
        return;
      }

      if (mod && event.code === 'KeyH') {
        event.preventDefault();
        setFindReplace(true);
        setFindOpen(true);
        return;
      }

      if ((event.code === 'Escape' || event.key === 'Escape') && findOpen) {
        event.preventDefault();
        handleCloseFind();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [status, isPhone, anyDialogOpen, findOpen, undo, redo, handleCloseFind]);

  if (isPhone) {
    return (
      <Box
        className={fontClassName.className}
        sx={{
          height: '100dvh',
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          p: 3,
          bgcolor: fill,
        }}
      >
        <Head>
          <title>{t('priceSheet')}</title>
        </Head>
        <Paper
          variant="outlined"
          sx={{
            p: 3,
            maxWidth: 360,
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          <Typography variant="body1" fontWeight={600}>
            {t('priceSheetPhone')}
          </Typography>
          <Button
            component={Link}
            href="/admin/prices/update"
            variant="contained"
            sx={{
              textTransform: 'none',
              bgcolor: navy,
              '&:hover': { bgcolor: '#1A1258' },
            }}
          >
            {t('updatePrices')}
          </Button>
        </Paper>
      </Box>
    );
  }

  if (status === 'loading' || status === 'signedOut' || status === 'denied') {
    return (
      <Box
        className={fontClassName.className}
        sx={{
          height: '100dvh',
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          bgcolor: fill,
        }}
      >
        <Head>
          <title>{t('priceSheet')}</title>
        </Head>
        <CircularProgress />
      </Box>
    );
  }

  if (status === 'busy' || status === 'empty') {
    return (
      <Box
        className={fontClassName.className}
        sx={{
          height: '100dvh',
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          p: 3,
          bgcolor: fill,
        }}
      >
        <Head>
          <title>{t('priceSheet')}</title>
        </Head>
        <Paper
          variant="outlined"
          sx={{
            p: 3,
            maxWidth: 420,
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          <Typography variant="body1" fontWeight={600}>
            {status === 'busy'
              ? t('priceSheetBusy')
              : t('priceSheetEmptyOffline')}
          </Typography>
          <Button
            variant="contained"
            onClick={() => {
              if (status === 'busy') {
                window.location.reload();
              } else {
                handleRefresh();
              }
            }}
            sx={{
              textTransform: 'none',
              bgcolor: navy,
              '&:hover': { bgcolor: '#1A1258' },
            }}
          >
            {t('priceSheetTryAgain')}
          </Button>
        </Paper>
      </Box>
    );
  }

  return (
    <Box
      className={fontClassName.className}
      sx={{
        height: '100dvh',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: '#fff',
      }}
    >
      <Head>
        <title>{t('priceSheet')}</title>
      </Head>

      <SheetToolbar
        filter={filter}
        onFilterChange={setFilter}
        onClearFilters={() => setFilter(EMPTY_FILTER)}
        categories={flattenedCategories}
        rates={rates}
        unsavedCount={unsavedCount}
        canUndo={canUndo}
        canRedo={canRedo}
        online={online}
        saving={saving}
        refreshing={refreshing}
        discardOpen={discardOpen}
        onDiscardOpenChange={setDiscardOpen}
        onUndo={undo}
        onRedo={redo}
        onSave={handleSaveRequest}
        onDiscardAll={discardAll}
        onRefresh={() => {
          handleRefresh();
        }}
        onOpenFind={() => {
          setFindReplace(false);
          setFindOpen(true);
        }}
      />

      <SheetNotice
        online={online}
        needsSignIn={needsSignIn}
        storageFailed={storageFailed}
        attentionCount={attentionCount}
        onOpenAttention={() => setAttentionOpen(true)}
      />

      {/* Main area: grid + narrow read-only rates panel */}
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          overflow: 'hidden',
        }}
      >
        <Box
          ref={gridContainerRef}
          sx={{
            flex: 1,
            minWidth: 0,
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          <SheetGrid
            ref={gridRef}
            rows={rows}
            pricesById={pricesById}
            edits={edits}
            rates={rates}
            categoryNames={categoryNames}
            labels={labels}
            highlight={matches}
            onChange={handleChange}
            onInvalid={handleInvalid}
            onPick={handlePick}
            onSelectionChange={handleSelectionChange}
          />

          <FindBar
            open={findOpen}
            showReplace={findReplace}
            query={findQuery}
            onQueryChange={handleFindQueryChange}
            replacement={findReplacement}
            onReplacementChange={setFindReplacement}
            matchIndex={activeMatchIndex}
            matchCount={matches.length}
            onNext={handleFindNext}
            onPrev={handleFindPrev}
            onReplace={handleReplaceOne}
            onReplaceAll={handleReplaceAll}
            onClose={handleCloseFind}
          />
        </Box>

        {/* Read-only rates sidebar */}
        <Box
          component="aside"
          sx={{
            width: 210,
            flexShrink: 0,
            borderLeft: `1px solid ${hairline}`,
            bgcolor: fill,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          <Box
            sx={{
              px: 1.25,
              py: 1,
              borderBottom: `1px solid ${hairline}`,
              bgcolor: '#fff',
            }}
          >
            <Typography variant="caption" fontWeight={700} color={navy}>
              {t('rate')}
            </Typography>
          </Box>

          <Box sx={{ flex: 1, overflowY: 'auto' }}>
            <Table size="small">
              <TableBody>
                {rates.map((rate) => (
                  <TableRow key={rate.id}>
                    <TableCell sx={{ py: 0.75, px: 1.25, fontSize: 12.5 }}>
                      <Box
                        sx={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 0.5,
                          flexWrap: 'wrap',
                        }}
                      >
                        <span>{rate.name}</span>
                        {rate.isDefault && (
                          <Chip
                            size="small"
                            label={t('default')}
                            sx={{
                              height: 18,
                              fontSize: 10,
                              '& .MuiChip-label': { px: 0.75 },
                            }}
                          />
                        )}
                      </Box>
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        py: 0.75,
                        px: 1.25,
                        fontSize: 12.5,
                        fontWeight: 600,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {rate.rate}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>

          <Box
            sx={{ p: 1, borderTop: `1px solid ${hairline}`, bgcolor: '#fff' }}
          >
            <Button
              component={Link}
              href="/admin/prices/update"
              size="small"
              variant="outlined"
              fullWidth
              sx={{ textTransform: 'none', fontSize: 12 }}
            >
              {t('updatePrices')}
            </Button>
          </Box>
        </Box>
      </Box>

      {/* Bottom status bar */}
      <Box
        component="footer"
        sx={{
          height: 28,
          flexShrink: 0,
          borderTop: `1px solid ${hairline}`,
          bgcolor: fill,
          px: 1.5,
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          fontSize: 12,
          color: muted,
          overflow: 'hidden',
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <Box
            component="span"
            sx={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              bgcolor: online ? onlineGreen : 'warning.main',
              display: 'inline-block',
            }}
          />
          <Typography variant="caption" color="text.secondary">
            {online ? t('chatOnline') : t('chatOffline')}
          </Typography>
        </Box>

        {savedAt != null && (
          <Typography variant="caption" color="text.secondary" noWrap>
            {t('priceSheetUpdatedAt', { time: formatSavedTime(savedAt) })}
          </Typography>
        )}

        {unsavedCount > 0 && (
          <Typography
            variant="caption"
            fontWeight={600}
            color="text.primary"
            noWrap
          >
            {t('priceSheetUnsaved', { count: unsavedCount })}
          </Typography>
        )}

        {queuedCount > 0 && (
          <Typography variant="caption" color="warning.dark" noWrap>
            {t('priceSheetQueued', { count: queuedCount })}
          </Typography>
        )}

        {saving != null && (
          <Typography variant="caption" color={navy} fontWeight={600} noWrap>
            {t('priceSheetSaving', { done: saving.done, total: saving.total })}
          </Typography>
        )}

        <Box
          sx={{
            ml: 'auto',
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {selection.count > 0 && (
            <Typography variant="caption" color="text.secondary" noWrap>
              {t('priceSheetSelected', { count: selection.count })}
            </Typography>
          )}
          {selection.sum != null && (
            <Typography
              variant="caption"
              color="text.primary"
              fontWeight={600}
              noWrap
            >
              {t('priceSheetSum', { sum: formatSum(selection.sum) })}
            </Typography>
          )}
        </Box>
      </Box>

      {/* Static dialogs so they are always present in the offline bundle */}
      <ReviewDialog
        open={reviewOpen}
        reasons={reviewList}
        pricesById={pricesById}
        edits={edits}
        onCancel={() => setReviewOpen(false)}
        onConfirm={handleConfirmReview}
      />

      <AttentionDialog
        open={attentionOpen}
        edits={edits}
        pricesById={pricesById}
        rates={rates}
        categoryNames={categoryNames}
        onKeepMine={keepMine}
        onKeepTheirs={keepTheirs}
        onDiscard={discard}
        onClose={handleCloseAttention}
      />

      <PickMenu
        open={pickState != null}
        field={pickState?.field ?? null}
        ids={pickState?.ids ?? []}
        anchor={pickState?.anchor ?? null}
        rates={rates}
        categories={flattenedCategories}
        onSelect={handleChange}
        onClose={handlePickClose}
      />

      <Snackbar
        open={snack != null}
        autoHideDuration={4000}
        onClose={() => setSnack(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        {snack != null ? (
          <Alert
            severity={snack.severity}
            onClose={() => setSnack(null)}
            variant="filled"
            sx={{ width: '100%' }}
          >
            {snack.text}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
