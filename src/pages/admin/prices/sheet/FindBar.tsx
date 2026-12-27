import { hairline, muted } from '@/styles/theme';
import CloseIcon from '@mui/icons-material/Close';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import {
  Box,
  Button,
  IconButton,
  Paper,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';

export interface FindBarProps {
  open: boolean;
  showReplace: boolean;
  query: string;
  onQueryChange: (value: string) => void;
  replacement: string;
  onReplacementChange: (value: string) => void;
  matchIndex: number;
  matchCount: number;
  onNext: () => void;
  onPrev: () => void;
  onReplace: () => void;
  onReplaceAll: () => void;
  onClose: () => void;
}

export default function FindBar({
  open,
  showReplace,
  query,
  onQueryChange,
  replacement,
  onReplacementChange,
  matchIndex,
  matchCount,
  onNext,
  onPrev,
  onReplace,
  onReplaceAll,
  onClose,
}: FindBarProps) {
  const t = useTranslations();
  const findInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const input = findInputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
  }, [open, showReplace]);

  if (!open) return null;

  const counterText =
    matchCount > 0 ? `${matchIndex + 1} / ${matchCount}` : '0 / 0';

  return (
    <Paper
      elevation={4}
      role="search"
      onKeyDown={(e) => {
        if (e.key === 'Escape' || e.code === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      sx={{
        position: 'absolute',
        top: 8,
        right: 12,
        zIndex: 20,
        p: 1,
        border: `1px solid ${hairline}`,
        borderRadius: 1.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 0.75,
        minWidth: 320,
        bgcolor: '#fff',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
        <TextField
          inputRef={findInputRef}
          size="small"
          placeholder={t('priceSheetFind')}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (e.shiftKey) onPrev();
              else onNext();
            }
          }}
          inputProps={{ 'aria-label': t('priceSheetFind') }}
          sx={{
            flex: 1,
            '& .MuiInputBase-root': {
              height: 36,
              fontSize: 15,
              fontWeight: 700,
            },
          }}
        />

        <Typography
          variant="caption"
          sx={{
            color: muted,
            minWidth: 56,
            textAlign: 'center',
            fontSize: 15,
            fontWeight: 700,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {counterText}
        </Typography>

        <Tooltip title={t('priceSheetPrevious')}>
          <span>
            <IconButton
              size="small"
              aria-label={t('priceSheetPrevious')}
              disabled={matchCount === 0}
              onClick={onPrev}
            >
              <KeyboardArrowUpIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>

        <Tooltip title={t('priceSheetNext')}>
          <span>
            <IconButton
              size="small"
              aria-label={t('priceSheetNext')}
              disabled={matchCount === 0}
              onClick={onNext}
            >
              <KeyboardArrowDownIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>

        <Tooltip title={t('close')}>
          <IconButton size="small" aria-label={t('close')} onClick={onClose}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>

      {showReplace && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <TextField
            size="small"
            placeholder={t('priceSheetReplaceWith')}
            value={replacement}
            onChange={(e) => onReplacementChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onReplace();
              }
            }}
            inputProps={{ 'aria-label': t('priceSheetReplaceWith') }}
            sx={{
              flex: 1,
              '& .MuiInputBase-root': {
                height: 36,
                fontSize: 15,
                fontWeight: 700,
              },
            }}
          />

          <Button
            size="small"
            variant="outlined"
            disabled={matchCount === 0}
            onClick={onReplace}
            sx={{
              textTransform: 'none',
              height: 36,
              px: 1,
              minWidth: 0,
              fontSize: 15,
              fontWeight: 700,
            }}
          >
            {t('priceSheetReplace')}
          </Button>

          <Button
            size="small"
            variant="outlined"
            disabled={matchCount === 0}
            onClick={onReplaceAll}
            sx={{
              textTransform: 'none',
              height: 36,
              px: 1,
              minWidth: 0,
              fontSize: 15,
              fontWeight: 700,
            }}
          >
            {t('priceSheetReplaceAll')}
          </Button>
        </Box>
      )}
    </Paper>
  );
}
