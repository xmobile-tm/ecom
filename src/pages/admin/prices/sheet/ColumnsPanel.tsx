import { Checkbox, FormControlLabel, List, ListItem } from '@mui/material';

import { COLUMNS, type SheetColumnId } from './gridModel';

export interface ColumnsPanelProps {
  labels: Record<SheetColumnId, string>;
  hidden: ReadonlySet<SheetColumnId>;
  onToggle: (id: SheetColumnId) => void;
}

export default function ColumnsPanel({
  labels,
  hidden,
  onToggle,
}: ColumnsPanelProps) {
  return (
    <List dense disablePadding sx={{ py: 0.5 }}>
      {COLUMNS.map((col) => {
        const locked = col.id === 'no' || col.id === 'name';
        const checked = locked || !hidden.has(col.id);
        const label = labels[col.id] ?? col.id;

        return (
          <ListItem key={col.id} disablePadding>
            <FormControlLabel
              disabled={locked}
              control={
                <Checkbox
                  size="small"
                  checked={checked}
                  disabled={locked}
                  onChange={() => {
                    if (!locked) onToggle(col.id);
                  }}
                  sx={{ py: 0.5, px: 0.75 }}
                />
              }
              label={label}
              slotProps={{
                typography: { fontSize: 15, fontWeight: 700, noWrap: true },
              }}
              sx={{
                mx: 0,
                px: 0.75,
                width: '100%',
                '& .MuiFormControlLabel-label': {
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                },
                '&:hover': locked ? undefined : { bgcolor: 'action.hover' },
              }}
            />
          </ListItem>
        );
      })}
    </List>
  );
}
