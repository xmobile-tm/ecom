import { Box, Button, Paper, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';

export type SelectionBarProps = {
  count: number;
  /** The most that may be decided at once. */
  max: number;
  busy?: boolean;
  onApprove: () => void;
  onReject: () => void;
  onClear: () => void;
};

/** Stays at the bottom of the list while cards are selected. */
export default function SelectionBar({
  count,
  max,
  busy = false,
  onApprove,
  onReject,
  onClear,
}: SelectionBarProps) {
  const t = useTranslations();
  if (count <= 0) return null;

  const action = {
    minHeight: 44,
    flex: '1 1 0',
    minWidth: 0,
    lineHeight: 1.3,
  } as const;

  return (
    <Paper
      elevation={8}
      data-testid="approval-selection-bar"
      sx={{
        position: 'sticky',
        bottom: 0,
        zIndex: (theme) => theme.zIndex.appBar,
        p: 1,
        pb: 'calc(8px + env(safe-area-inset-bottom))',
        borderRadius: 2,
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography
          role="status"
          fontWeight={600}
          sx={{ flex: 1, minWidth: 0, pl: 0.5 }}
        >
          {t('approvalSelectedCount', { count, max })}
        </Typography>
        <Button
          color="inherit"
          disabled={busy}
          onClick={onClear}
          sx={{ minHeight: 44 }}
        >
          {t('approvalClearSelection')}
        </Button>
      </Box>
      <Box sx={{ display: 'flex', gap: 1 }}>
        <Button
          variant="outlined"
          color="error"
          disabled={busy}
          onClick={onReject}
          sx={action}
        >
          {t('approvalRejectSelected')}
        </Button>
        <Button
          variant="contained"
          color="success"
          disabled={busy}
          onClick={onApprove}
          sx={action}
        >
          {t('approvalApproveSelected')}
        </Button>
      </Box>
    </Paper>
  );
}
