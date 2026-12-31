import type { ApprovalNotice } from '@/pages/components/admin/approvals/useApprovalDecisions';
import { Alert, Snackbar, Typography } from '@mui/material';

/**
 * What an approvals action did. At the top: the selection bar and the buttons
 * are at the bottom.
 */
export default function NoticeSnackbar({
  notice,
  onClose,
}: {
  notice: ApprovalNotice | null;
  onClose: () => void;
}) {
  return (
    <Snackbar
      open={!!notice}
      // A problem stays until it is closed.
      autoHideDuration={notice?.severity === 'success' ? 4000 : null}
      onClose={(_, reason) => {
        if (reason !== 'clickaway') onClose();
      }}
      anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
    >
      {notice ? (
        <Alert
          severity={notice.severity}
          onClose={onClose}
          sx={{
            width: '100%',
            maxHeight: '50dvh',
            overflowY: 'auto',
            overflowWrap: 'anywhere',
            boxShadow: 3,
          }}
        >
          {notice.message}
          {notice.lines?.map((line, index) => (
            // eslint-disable-next-line react/no-array-index-key -- plain text, two may be alike
            <Typography key={index} variant="body2" sx={{ mt: 0.5 }}>
              {line}
            </Typography>
          ))}
        </Alert>
      ) : undefined}
    </Snackbar>
  );
}
