import { Box } from '@mui/material';

interface SaleFeedbackProps {
  /** Whole percent off, or null when the row is not on sale. */
  percent: number | null;
}

// Drawn over the cell's padding, so it never moves the text being edited or
// changes the row height. The parent cell must be `relative`.
export default function SaleFeedback({ percent }: SaleFeedbackProps) {
  if (percent == null) return null;

  return (
    <Box
      component="span"
      sx={{
        position: 'absolute',
        left: 16,
        bottom: 1,
        px: 0.5,
        borderRadius: 1,
        bgcolor: 'error.main',
        color: 'error.contrastText',
        fontSize: 11,
        fontWeight: 700,
        lineHeight: '14px',
        pointerEvents: 'none',
      }}
    >
      {`-${percent}%`}
    </Box>
  );
}
