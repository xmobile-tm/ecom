import {
  categoryMenuItems,
  type CategoryOption,
} from '@/pages/product/components/categoryOptions';
import { fill, hairline, navy } from '@/styles/theme';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DownloadIcon from '@mui/icons-material/Download';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import RedoIcon from '@mui/icons-material/Redo';
import RefreshIcon from '@mui/icons-material/Refresh';
import SaveIcon from '@mui/icons-material/Save';
import SearchIcon from '@mui/icons-material/Search';
import UndoIcon from '@mui/icons-material/Undo';
import UploadIcon from '@mui/icons-material/Upload';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControl,
  IconButton,
  InputAdornment,
  MenuItem,
  Select,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

import type { RowFilter } from './rows';
import type { SheetRate } from './types';

const FILTER_SELECT_SX = {
  height: 38,
  fontSize: 15,
  fontWeight: 600,
  '& .MuiSelect-select': {
    py: 0,
    lineHeight: '38px',
    fontSize: 15,
    fontWeight: 600,
  },
};

const FILTER_MENU_ITEM_SX = {
  fontSize: 15,
  fontWeight: 600,
};

const FILTER_MENU_PROPS = {
  PaperProps: {
    sx: {
      '& .MuiMenuItem-root': {
        fontSize: 15,
        fontWeight: 600,
      },
      '& .MuiMenuItem-root .MuiTypography-root': {
        fontSize: 15,
        fontWeight: 600,
      },
    },
  },
};

export interface SheetToolbarProps {
  filter: RowFilter;
  onFilterChange: (next: RowFilter) => void;
  onClearFilters: () => void;
  categories: CategoryOption[];
  rates: SheetRate[];
  unsavedCount: number;
  canUndo: boolean;
  canRedo: boolean;
  online: boolean;
  saving: { done: number; total: number } | null;
  refreshing: boolean;
  discardOpen: boolean;
  onDiscardOpenChange: (open: boolean) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onDiscardAll: () => void;
  onRefresh: () => void;
  onOpenFind: () => void;
  uploadDisabled: boolean;
  onMail: () => void;
  onDownload: () => void;
  onOpenUpload: () => void;
}

export default function SheetToolbar({
  filter,
  onFilterChange,
  onClearFilters,
  categories,
  rates,
  unsavedCount,
  canUndo,
  canRedo,
  online,
  saving,
  refreshing,
  discardOpen,
  onDiscardOpenChange,
  onUndo,
  onRedo,
  onSave,
  onDiscardAll,
  onRefresh,
  onOpenFind,
  uploadDisabled,
  onMail,
  onDownload,
  onOpenUpload,
}: SheetToolbarProps) {
  const t = useTranslations();

  const filtersActive =
    filter.text !== '' ||
    filter.categoryId !== '' ||
    filter.only !== '' ||
    filter.rateId !== null;

  const isSaving = saving != null;
  let saveLabel = t('save');
  if (isSaving) {
    saveLabel = t('priceSheetSaving', {
      done: saving.done,
      total: saving.total,
    });
  } else if (unsavedCount > 0) {
    saveLabel = `${t('save')} (${unsavedCount})`;
  }

  return (
    <Box sx={{ flexShrink: 0 }}>
      {/* Slim top bar */}
      <Box
        component="header"
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 1,
          px: 1.5,
          py: 0.75,
          minHeight: 52,
          bgcolor: '#fff',
          borderBottom: `1px solid ${hairline}`,
        }}
      >
        <Tooltip title={t('adminPanel')}>
          <IconButton
            component={Link}
            href="/admin"
            size="small"
            aria-label={t('adminPanel')}
            sx={{ color: navy }}
          >
            <ArrowBackIcon fontSize="small" />
          </IconButton>
        </Tooltip>

        <Typography
          component="h1"
          noWrap
          sx={{
            fontSize: 18,
            fontWeight: 600,
            color: navy,
            mr: 'auto',
          }}
        >
          {t('priceSheet')}
        </Typography>

        <Tooltip title={t('priceSheetFind')}>
          <IconButton
            size="small"
            aria-label={t('priceSheetFind')}
            onClick={onOpenFind}
          >
            <SearchIcon fontSize="small" />
          </IconButton>
        </Tooltip>

        <Tooltip title={t('priceSheetUndo')}>
          <span>
            <IconButton
              size="small"
              aria-label={t('priceSheetUndo')}
              disabled={!canUndo}
              onClick={onUndo}
            >
              <UndoIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>

        <Tooltip title={t('priceSheetRedo')}>
          <span>
            <IconButton
              size="small"
              aria-label={t('priceSheetRedo')}
              disabled={!canRedo}
              onClick={onRedo}
            >
              <RedoIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>

        <Tooltip title={t('priceSheetRefresh')}>
          <span>
            <IconButton
              size="small"
              aria-label={t('priceSheetRefresh')}
              disabled={refreshing || !online}
              onClick={onRefresh}
            >
              <RefreshIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>

        <Button
          size="small"
          variant="outlined"
          color="inherit"
          startIcon={<MailOutlineIcon fontSize="small" />}
          onClick={onMail}
          sx={{
            textTransform: 'none',
            height: 38,
            fontSize: 15,
            fontWeight: 600,
          }}
        >
          {t('priceSheetSendMail')}
        </Button>

        <Button
          size="small"
          variant="outlined"
          color="inherit"
          startIcon={<DownloadIcon fontSize="small" />}
          onClick={onDownload}
          sx={{
            textTransform: 'none',
            height: 38,
            fontSize: 15,
            fontWeight: 600,
          }}
        >
          {t('priceSheetDownload')}
        </Button>

        <Button
          size="small"
          variant="outlined"
          color="inherit"
          startIcon={<UploadIcon fontSize="small" />}
          disabled={uploadDisabled}
          onClick={onOpenUpload}
          sx={{
            textTransform: 'none',
            height: 38,
            fontSize: 15,
            fontWeight: 600,
          }}
        >
          {t('uploadPrices')}
        </Button>

        <Button
          size="small"
          variant="outlined"
          color="inherit"
          startIcon={<DeleteOutlineIcon fontSize="small" />}
          disabled={unsavedCount === 0 || isSaving}
          onClick={() => onDiscardOpenChange(true)}
          sx={{
            textTransform: 'none',
            height: 38,
            fontSize: 15,
            fontWeight: 600,
          }}
        >
          {t('discard')}
        </Button>

        <Button
          size="small"
          variant="contained"
          startIcon={<SaveIcon fontSize="small" />}
          disabled={unsavedCount === 0 || isSaving}
          onClick={onSave}
          sx={{
            textTransform: 'none',
            height: 38,
            fontSize: 15,
            fontWeight: 600,
            bgcolor: navy,
            '&:hover': { bgcolor: '#1A1258' },
          }}
        >
          {saveLabel}
        </Button>
      </Box>

      {/* Filter row */}
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 1,
          px: 1.5,
          py: 0.75,
          bgcolor: fill,
          borderBottom: `1px solid ${hairline}`,
        }}
      >
        <TextField
          size="small"
          placeholder={t('search')}
          value={filter.text}
          onChange={(e) => onFilterChange({ ...filter, text: e.target.value })}
          inputProps={{ 'aria-label': t('search') }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} />
              </InputAdornment>
            ),
          }}
          sx={{
            width: 240,
            bgcolor: '#fff',
            '& .MuiInputBase-root': {
              height: 38,
              fontSize: 15,
              fontWeight: 600,
            },
            '& .MuiInputBase-input': {
              fontSize: 15,
              fontWeight: 600,
            },
            '& input::placeholder': {
              fontSize: 15,
              fontWeight: 600,
            },
          }}
        />

        <FormControl size="small" sx={{ minWidth: 180, bgcolor: '#fff' }}>
          <Select
            displayEmpty
            value={filter.categoryId}
            inputProps={{ 'aria-label': t('category') }}
            MenuProps={FILTER_MENU_PROPS}
            renderValue={(selected) => {
              if (selected === '') {
                return (
                  <Box
                    component="span"
                    sx={{
                      color: 'text.secondary',
                      fontSize: 15,
                      fontWeight: 600,
                    }}
                  >
                    {t('category')}
                  </Box>
                );
              }
              return (
                categories.find((c) => c.id === selected)?.name ?? selected
              );
            }}
            onChange={(e) =>
              onFilterChange({ ...filter, categoryId: e.target.value })
            }
            sx={FILTER_SELECT_SX}
          >
            <MenuItem value="" sx={FILTER_MENU_ITEM_SX}>
              {t('allCategories')}
            </MenuItem>
            {categoryMenuItems(categories)}
          </Select>
        </FormControl>

        <FormControl size="small" sx={{ minWidth: 150, bgcolor: '#fff' }}>
          <Select<RowFilter['only']>
            displayEmpty
            value={filter.only}
            inputProps={{ 'aria-label': t('all') }}
            MenuProps={FILTER_MENU_PROPS}
            renderValue={(selected) => {
              if (selected === '') {
                return (
                  <Box
                    component="span"
                    sx={{
                      color: 'text.secondary',
                      fontSize: 15,
                      fontWeight: 600,
                    }}
                  >
                    {t('all')}
                  </Box>
                );
              }
              if (selected === 'edited') return t('priceSheetOnlyEdited');
              if (selected === 'attention') return t('priceSheetOnlyAttention');
              if (selected === 'onSale') return t('priceSheetOnSale');
              return t('outOfStock');
            }}
            onChange={(e) =>
              onFilterChange({
                ...filter,
                only: e.target.value as RowFilter['only'],
              })
            }
            sx={FILTER_SELECT_SX}
          >
            <MenuItem value="" sx={FILTER_MENU_ITEM_SX}>
              {t('all')}
            </MenuItem>
            <MenuItem value="edited" sx={FILTER_MENU_ITEM_SX}>
              {t('priceSheetOnlyEdited')}
            </MenuItem>
            <MenuItem value="attention" sx={FILTER_MENU_ITEM_SX}>
              {t('priceSheetOnlyAttention')}
            </MenuItem>
            <MenuItem value="onSale" sx={FILTER_MENU_ITEM_SX}>
              {t('priceSheetOnSale')}
            </MenuItem>
            <MenuItem value="outOfStock" sx={FILTER_MENU_ITEM_SX}>
              {t('outOfStock')}
            </MenuItem>
          </Select>
        </FormControl>

        <FormControl size="small" sx={{ minWidth: 150, bgcolor: '#fff' }}>
          <Select
            displayEmpty
            value={filter.rateId == null ? '' : String(filter.rateId)}
            inputProps={{ 'aria-label': t('rate') }}
            MenuProps={FILTER_MENU_PROPS}
            renderValue={(selected) => {
              if (selected === '') {
                return (
                  <Box
                    component="span"
                    sx={{
                      color: 'text.secondary',
                      fontSize: 15,
                      fontWeight: 600,
                    }}
                  >
                    {t('rate')}
                  </Box>
                );
              }
              const found = rates.find((r) => String(r.id) === selected);
              return found ? `${found.name} (${found.rate})` : selected;
            }}
            onChange={(e) => {
              const raw = e.target.value;
              onFilterChange({
                ...filter,
                rateId: raw === '' ? null : Number(raw),
              });
            }}
            sx={FILTER_SELECT_SX}
          >
            <MenuItem value="" sx={FILTER_MENU_ITEM_SX}>
              {t('allRates')}
            </MenuItem>
            {rates.map((rate) => (
              <MenuItem
                key={rate.id}
                value={String(rate.id)}
                sx={FILTER_MENU_ITEM_SX}
              >
                {rate.name} ({rate.rate})
              </MenuItem>
            ))}
          </Select>
        </FormControl>

        {filtersActive && (
          <Button
            size="small"
            onClick={onClearFilters}
            sx={{
              textTransform: 'none',
              height: 38,
              fontSize: 15,
              fontWeight: 600,
            }}
          >
            {t('clearFilters')}
          </Button>
        )}
      </Box>

      {/* Discard confirmation dialog */}
      <Dialog
        open={discardOpen}
        onClose={() => onDiscardOpenChange(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ fontSize: 18, fontWeight: 600 }}>
          {t('discard')}
        </DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ fontSize: 15, fontWeight: 600 }}>
            {t('priceSheetDiscardConfirm')}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => onDiscardOpenChange(false)}
            sx={{ textTransform: 'none', fontSize: 15, fontWeight: 600 }}
          >
            {t('cancel')}
          </Button>
          <Button
            color="error"
            variant="contained"
            autoFocus
            onClick={() => {
              onDiscardOpenChange(false);
              onDiscardAll();
            }}
            sx={{ textTransform: 'none', fontSize: 15, fontWeight: 600 }}
          >
            {t('discard')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
