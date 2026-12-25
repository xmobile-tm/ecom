import type {
  ApprovalAuthor,
  ApprovalCounts,
  ApprovalKind,
  ApprovalTab,
} from '@/lib/suggestions/apiTypes';
import type { ApprovalQuery } from '@/pages/components/admin/approvals/useApprovalList';
import { Box, Chip, MenuItem, Tab, Tabs, TextField } from '@mui/material';
import { useTranslations } from 'next-intl';

const TABS: { value: ApprovalTab; labelKey: string }[] = [
  { value: 'waiting', labelKey: 'approvalTabWaiting' },
  { value: 'outdated', labelKey: 'approvalTabOutdated' },
  { value: 'history', labelKey: 'approvalTabHistory' },
];

const KINDS: Record<ApprovalKind, string> = {
  product: 'approvalKindProduct',
  price: 'approvalKindPrice',
  category: 'approvalKindCategory',
  brand: 'approvalKindBrand',
};

const AUTHOR_MARKERS: Partial<Record<ApprovalAuthor['state'], string>> = {
  demoted: 'approvalAuthorDemoted',
  deleted: 'approvalAuthorDeleted',
};

const ITEM = { minHeight: 44, whiteSpace: 'normal' } as const;

export type ApprovalFiltersProps = {
  query: ApprovalQuery;
  onChange: (query: ApprovalQuery) => void;
  counts?: ApprovalCounts;
  /** Without it there is no Helper filter. */
  authors?: ApprovalAuthor[];
};

/** The tabs with their numbers, and the Helper and kind filters. */
export default function ApprovalFilters({
  query,
  onChange,
  counts,
  authors,
}: ApprovalFiltersProps) {
  const t = useTranslations();

  const select = (
    label: string,
    value: string,
    onSelect: (next: string) => void,
    options: { value: string; label: string }[],
  ) => (
    <TextField
      select
      size="small"
      label={label}
      value={value}
      onChange={(event) => onSelect(event.target.value)}
      SelectProps={{ displayEmpty: true }}
      InputLabelProps={{ shrink: true }}
      InputProps={{ notched: true }}
      sx={{
        flex: '1 1 0',
        minWidth: 0,
        '& .MuiInputBase-root': { minHeight: 44, bgcolor: '#fff' },
      }}
    >
      <MenuItem value="" sx={ITEM}>
        {t('approvalFilterAll')}
      </MenuItem>
      {options.map((option) => (
        <MenuItem key={option.value} value={option.value} sx={ITEM}>
          {option.label}
        </MenuItem>
      ))}
    </TextField>
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Tabs
        value={query.tab}
        onChange={(_, tab: ApprovalTab) => onChange({ ...query, tab })}
        variant="fullWidth"
        sx={{ borderBottom: 1, borderColor: 'divider' }}
      >
        {TABS.map(({ value, labelKey }) => {
          const count = value === 'history' ? 0 : counts?.[value] ?? 0;
          return (
            <Tab
              key={value}
              value={value}
              // Not upper case: long tk and tr names must fit three across on a phone.
              sx={{
                minHeight: 48,
                minWidth: 0,
                px: 0.5,
                textTransform: 'none',
                overflowWrap: 'anywhere',
              }}
              label={
                <Box
                  component="span"
                  sx={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'center',
                    alignItems: 'center',
                    columnGap: 0.75,
                  }}
                >
                  {t(labelKey)}
                  {count > 0 && (
                    <Chip
                      component="span"
                      size="small"
                      color={value === 'waiting' ? 'error' : 'default'}
                      label={count}
                      sx={{ height: 20, fontWeight: 700 }}
                    />
                  )}
                </Box>
              }
            />
          );
        })}
      </Tabs>
      <Box sx={{ display: 'flex', gap: 1 }}>
        {authors &&
          select(
            t('approvalFilterAuthor'),
            query.author,
            (author) => onChange({ ...query, author }),
            authors.map(({ id, name, state }) => {
              const marker = AUTHOR_MARKERS[state];
              return {
                value: id,
                label: marker ? `${name} (${t(marker)})` : name,
              };
            }),
          )}
        {select(
          t('approvalFilterKind'),
          query.kind,
          (kind) => onChange({ ...query, kind: kind as ApprovalKind | '' }),
          Object.entries(KINDS).map(([value, labelKey]) => ({
            value,
            label: t(labelKey),
          })),
        )}
      </Box>
    </Box>
  );
}
