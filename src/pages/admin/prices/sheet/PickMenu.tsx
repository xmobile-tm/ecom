import type { CategoryOption } from '@/pages/product/components/categoryOptions';
import { hairline, muted } from '@/styles/theme';
import {
  Box,
  List,
  ListItemButton,
  ListItemText,
  Popover,
  TextField,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { CellChange, SheetRate } from './types';

export interface PickAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PickMenuProps {
  open: boolean;
  field: 'rate' | 'category' | null;
  ids: string[];
  current: number | string | null | undefined;
  anchor: PickAnchor | null;
  rates: SheetRate[];
  categories: CategoryOption[];
  onSelect: (changes: CellChange[]) => void;
  onClose: () => void;
}

interface PickOption {
  key: string;
  label: string;
  value: number | string | null;
  depth: number;
  hint?: string;
}

function initialIndex(
  options: PickOption[],
  current: number | string | null | undefined,
): number {
  if (current === undefined) return -1;
  return options.findIndex((opt) => opt.value === current);
}

export default function PickMenu({
  open,
  field,
  ids,
  current,
  anchor,
  rates,
  categories,
  onSelect,
  onClose,
}: PickMenuProps) {
  const t = useTranslations();
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const [scrollSeq, setScrollSeq] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<(HTMLElement | null)[]>([]);
  const lastScrolledSeqRef = useRef(0);

  const options = useMemo<PickOption[]>(() => {
    if (field === 'rate') {
      return rates.map((rate) => ({
        key: String(rate.id),
        label: `${rate.name} (${rate.rate})`,
        value: rate.id,
        depth: 0,
        hint: rate.isDefault ? t('default') : undefined,
      }));
    }
    if (field === 'category') {
      return [
        {
          key: '__none__',
          label: t('noCategory'),
          value: null,
          depth: 0,
        },
        ...categories.map((cat) => ({
          key: cat.id,
          label: cat.name,
          value: cat.id,
          depth: cat.depth,
        })),
      ];
    }
    return [];
  }, [field, rates, categories, t]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q === '') return options;
    return options.filter((opt) => opt.label.toLowerCase().includes(q));
  }, [options, search]);

  const optionsRef = useRef(options);
  optionsRef.current = options;
  const currentRef = useRef(current);
  currentRef.current = current;

  useEffect(() => {
    if (!open) return undefined;
    setSearch('');
    setActiveIndex(initialIndex(optionsRef.current, currentRef.current));
    setScrollSeq((n) => n + 1);
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 0);
    return () => clearTimeout(timer);
  }, [open, field]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(filtered.length - 1);
    }
  }, [activeIndex, filtered.length]);

  useEffect(() => {
    if (!open || scrollSeq === lastScrolledSeqRef.current) return;
    lastScrolledSeqRef.current = scrollSeq;
    if (activeIndex >= 0) {
      optionRefs.current[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [open, activeIndex, scrollSeq]);

  const commit = (option: PickOption) => {
    if (field == null || ids.length === 0 || option.value === current) {
      onClose();
      return;
    }
    const changes: CellChange[] = ids.map((id) => ({
      id,
      field,
      value: option.value,
    }));
    onSelect(changes);
    onClose();
  };

  return (
    <Popover
      open={open && anchor != null && field != null}
      onClose={onClose}
      disableRestoreFocus
      anchorReference="anchorPosition"
      anchorPosition={
        anchor != null
          ? {
              top: Math.round(anchor.y + anchor.height),
              left: Math.round(anchor.x),
            }
          : undefined
      }
      slotProps={{
        paper: {
          sx: {
            width: 260,
            maxHeight: 320,
            display: 'flex',
            flexDirection: 'column',
            border: `1px solid ${hairline}`,
          },
        },
      }}
    >
      <Box sx={{ p: 1, borderBottom: `1px solid ${hairline}` }}>
        <TextField
          inputRef={inputRef}
          autoFocus
          fullWidth
          size="small"
          placeholder={t('search')}
          value={search}
          onChange={(e) => {
            const next = e.target.value;
            setSearch(next);
            setActiveIndex(
              next.trim() === '' ? initialIndex(options, current) : 0,
            );
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (filtered.length === 0) return;
              setActiveIndex((prev) =>
                prev < 0 ? 0 : (prev + 1) % filtered.length,
              );
              setScrollSeq((n) => n + 1);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              if (filtered.length === 0) return;
              setActiveIndex((prev) =>
                prev <= 0 ? filtered.length - 1 : prev - 1,
              );
              setScrollSeq((n) => n + 1);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (e.repeat || activeIndex < 0) return;
              if (filtered[activeIndex] != null) {
                commit(filtered[activeIndex]);
              }
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }
          }}
          inputProps={{ 'aria-label': t('search') }}
          sx={{
            '& .MuiInputBase-root': {
              height: 38,
              fontSize: 15,
              fontWeight: 600,
            },
          }}
        />
      </Box>

      <List
        dense
        disablePadding
        role="listbox"
        sx={{ overflowY: 'auto', flex: 1, py: 0.5 }}
      >
        {filtered.map((option, index) => (
          <ListItemButton
            key={option.key}
            ref={(el) => {
              optionRefs.current[index] = el;
            }}
            role="option"
            selected={index === activeIndex}
            aria-selected={index === activeIndex}
            onMouseEnter={() => setActiveIndex(index)}
            onClick={() => commit(option)}
            sx={{ pl: 1.5 + option.depth * 1.5, py: 0.5 }}
          >
            <ListItemText
              primary={option.label}
              primaryTypographyProps={{
                fontSize: 15,
                fontWeight: 600,
                noWrap: true,
              }}
            />
            {option.hint && (
              <Typography
                variant="caption"
                sx={{ color: muted, ml: 1, fontSize: 15, fontWeight: 600 }}
              >
                {option.hint}
              </Typography>
            )}
          </ListItemButton>
        ))}
      </List>
    </Popover>
  );
}
