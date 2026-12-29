import { fill, hairline, navy } from '@/styles/theme';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableRow,
  Tabs,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import dynamic, { type DynamicOptionsLoadingProps } from 'next/dynamic';
import Link from 'next/link';
import type React from 'react';
import { Component, Fragment, useCallback, useEffect, useState } from 'react';

import ColumnsPanel from './ColumnsPanel';
import type { DownloadPanelProps, ExportActions } from './DownloadPanel';
import type { SheetColumnId } from './gridModel';
import type { SheetEdits, SheetRate } from './types';
import type { SessionDownloadData } from './useDownloadData';

export type SidebarTab = 'rates' | 'columns' | 'download';

export interface SheetSidebarProps {
  tab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  rates: SheetRate[];
  labels: Record<SheetColumnId, string>;
  hidden: ReadonlySet<SheetColumnId>;
  onToggleColumn: (id: SheetColumnId) => void;
  online: boolean;
  needsSignIn?: boolean;
  unsaved: boolean;
  version: number;
  edits?: SheetEdits;
  sessionData?: SessionDownloadData;
  exportActionsRef: React.MutableRefObject<ExportActions | null>;
  onDownloadReadyChange: (ready: boolean) => void;
  onAddRate: () => void;
  onRenameRate: (rate: SheetRate) => void;
}

function DownloadChunkFallback({
  error,
  isLoading,
  retry,
}: DynamicOptionsLoadingProps) {
  const t = useTranslations();

  if (error) {
    return (
      <Box
        sx={{
          p: 2,
          display: 'flex',
          flexDirection: 'column',
          gap: 1.5,
          alignItems: 'flex-start',
        }}
      >
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ fontSize: 15, fontWeight: 600 }}
        >
          {t('priceSheetNeedsInternet')}
        </Typography>
        {retry != null && (
          <Button
            size="small"
            variant="outlined"
            onClick={retry}
            sx={{ textTransform: 'none', fontSize: 15, fontWeight: 600 }}
          >
            {t('priceSheetTryAgain')}
          </Button>
        )}
      </Box>
    );
  }

  if (isLoading) {
    return (
      <Box sx={{ p: 3, display: 'flex', justifyContent: 'center' }}>
        <CircularProgress size={24} />
      </Box>
    );
  }

  return null;
}

export const DownloadPanel = dynamic<DownloadPanelProps>(
  () => import('./DownloadPanel'),
  {
    ssr: false,
    loading: DownloadChunkFallback,
  },
);

interface DownloadErrorBoundaryProps {
  message: string;
  retryLabel: string;
  onError: () => void;
  children: React.ReactNode;
}

interface DownloadErrorBoundaryState {
  hasError: boolean;
  retryKey: number;
}

export class DownloadErrorBoundary extends Component<
  DownloadErrorBoundaryProps,
  DownloadErrorBoundaryState
> {
  constructor(props: DownloadErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, retryKey: 0 };
  }

  static getDerivedStateFromError(): Partial<DownloadErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch() {
    const { onError } = this.props;
    onError();
  }

  handleRetry = () => {
    this.setState((prev) => ({
      hasError: false,
      retryKey: prev.retryKey + 1,
    }));
  };

  render() {
    const { hasError, retryKey } = this.state;
    const { children, message, retryLabel } = this.props;

    if (hasError) {
      return (
        <Box
          sx={{
            p: 2,
            display: 'flex',
            flexDirection: 'column',
            gap: 1.5,
            alignItems: 'flex-start',
          }}
        >
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ fontSize: 15, fontWeight: 600 }}
          >
            {message}
          </Typography>
          <Button
            size="small"
            variant="outlined"
            onClick={this.handleRetry}
            sx={{ textTransform: 'none', fontSize: 15, fontWeight: 600 }}
          >
            {retryLabel}
          </Button>
        </Box>
      );
    }

    return <Fragment key={retryKey}>{children}</Fragment>;
  }
}

export default function SheetSidebar({
  tab,
  onTabChange,
  rates,
  labels,
  hidden,
  onToggleColumn,
  online,
  needsSignIn = false,
  unsaved,
  version,
  edits,
  sessionData,
  exportActionsRef,
  onDownloadReadyChange,
  onAddRate,
  onRenameRate,
}: SheetSidebarProps) {
  const t = useTranslations();

  const [downloadMounted, setDownloadMounted] = useState(false);
  const [downloadReady, setDownloadReady] = useState(false);
  const shouldMountDownload = downloadMounted || tab === 'download';

  const handleDownloadReadyChange = useCallback(
    (ready: boolean) => {
      setDownloadReady(ready);
      onDownloadReadyChange(ready);
    },
    [onDownloadReadyChange],
  );

  const showOfflinePlaceholder =
    tab === 'download' && !online && !downloadReady && !needsSignIn;

  useEffect(() => {
    if (shouldMountDownload && !downloadMounted) {
      setDownloadMounted(true);
    }
  }, [shouldMountDownload, downloadMounted]);

  return (
    <Box
      component="aside"
      sx={{
        width: 280,
        flexShrink: 0,
        borderLeft: `1px solid ${hairline}`,
        bgcolor: fill,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <Box sx={{ borderBottom: `1px solid ${hairline}`, bgcolor: '#fff' }}>
        <Tabs
          value={tab}
          onChange={(_, next: SidebarTab) => onTabChange(next)}
          variant="fullWidth"
          sx={{
            minHeight: 42,
            '& .MuiTab-root': {
              minHeight: 42,
              minWidth: 0,
              px: 0.5,
              py: 0.5,
              fontSize: 14,
              fontWeight: 600,
              textTransform: 'none',
            },
          }}
        >
          <Tab value="rates" label={t('rate')} />
          <Tab value="columns" label={t('priceSheetColumns')} />
          <Tab value="download" label={t('priceSheetDownload')} />
        </Tabs>
      </Box>

      {tab === 'rates' && (
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          <Box sx={{ flex: 1, overflowY: 'auto' }}>
            <Table size="small">
              <TableBody>
                {rates.map((rate) => (
                  <TableRow key={rate.id}>
                    <TableCell
                      sx={{
                        py: 0.75,
                        px: 1.25,
                        fontSize: 15,
                        fontWeight: 600,
                      }}
                    >
                      <Box
                        sx={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 0.5,
                          flexWrap: 'wrap',
                        }}
                      >
                        <span>{rate.name}</span>
                        <IconButton
                          size="small"
                          aria-label={t('renameRate')}
                          title={t('renameRate')}
                          disabled={!online}
                          onClick={() => onRenameRate(rate)}
                          sx={{ p: 0.25 }}
                        >
                          <EditOutlinedIcon sx={{ fontSize: 18 }} />
                        </IconButton>
                        {rate.isDefault && (
                          <Chip
                            size="small"
                            label={t('default')}
                            sx={{
                              height: 26,
                              fontSize: 15,
                              fontWeight: 600,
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
                        fontSize: 15,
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
            sx={{
              p: 1,
              borderTop: `1px solid ${hairline}`,
              bgcolor: '#fff',
              display: 'flex',
              flexDirection: 'column',
              gap: 1,
            }}
          >
            <Button
              size="small"
              variant="contained"
              fullWidth
              startIcon={<AddIcon fontSize="small" />}
              disabled={!online}
              onClick={onAddRate}
              sx={{
                textTransform: 'none',
                fontSize: 15,
                fontWeight: 600,
                bgcolor: navy,
                '&:hover': { bgcolor: '#1A1258' },
              }}
            >
              {t('addRate')}
            </Button>
            <Button
              component={Link}
              href="/admin/prices/update"
              size="small"
              variant="outlined"
              fullWidth
              sx={{ textTransform: 'none', fontSize: 15, fontWeight: 600 }}
            >
              {t('updatePrices')}
            </Button>
          </Box>
        </Box>
      )}

      {tab === 'columns' && (
        <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', bgcolor: '#fff' }}>
          <ColumnsPanel
            labels={labels}
            hidden={hidden}
            onToggle={onToggleColumn}
          />
        </Box>
      )}

      {showOfflinePlaceholder && (
        <Box sx={{ p: 2 }}>
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ fontSize: 15, fontWeight: 600 }}
          >
            {t('priceSheetNeedsInternet')}
          </Typography>
        </Box>
      )}

      {shouldMountDownload && (
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display:
              tab === 'download' && !showOfflinePlaceholder ? 'flex' : 'none',
            flexDirection: 'column',
            overflow: 'hidden',
            bgcolor: '#fff',
          }}
        >
          <DownloadErrorBoundary
            message={t('priceSheetNeedsInternet')}
            retryLabel={t('priceSheetTryAgain')}
            onError={() => handleDownloadReadyChange(false)}
          >
            <DownloadPanel
              unsaved={unsaved}
              online={online}
              version={version}
              edits={edits}
              sessionData={sessionData}
              sessionRejected={needsSignIn}
              suppressNeedsInternet={showOfflinePlaceholder}
              actionsRef={exportActionsRef}
              onReadyChange={handleDownloadReadyChange}
            />
          </DownloadErrorBoundary>
        </Box>
      )}
    </Box>
  );
}
