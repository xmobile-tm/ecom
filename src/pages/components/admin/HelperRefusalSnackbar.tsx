import {
  HELPER_REFUSAL_MESSAGE_KEY,
  subscribeHelperRefusal,
} from '@/pages/lib/helperRefusal';
import { fontClassName } from '@/styles/theme';
import { Alert, Portal, Snackbar } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

/** Tells a Helper that the server did not save their change. */
export default function HelperRefusalSnackbar() {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  // Remounts the snackbar, so that each new refusal gets the full time.
  const [count, setCount] = useState(0);

  useEffect(
    () =>
      subscribeHelperRefusal(() => {
        setCount((prev) => prev + 1);
        setOpen(true);
      }),
    [],
  );

  if (!open) return null;

  return (
    // In the body, added after any open dialog, so the dialog does not hide it
    // from screen readers. At the top: screens put their own toasts at the bottom.
    <Portal>
      <Snackbar
        key={count}
        open
        autoHideDuration={8000}
        onClose={(_, reason) => {
          if (reason !== 'clickaway') setOpen(false);
        }}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
        sx={{ zIndex: (theme) => theme.zIndex.tooltip + 2 }}
      >
        <Alert
          severity="warning"
          variant="filled"
          onClose={() => setOpen(false)}
          className={fontClassName.className}
          sx={{ width: '100%', alignItems: 'center' }}
        >
          {t(HELPER_REFUSAL_MESSAGE_KEY)}
        </Alert>
      </Snackbar>
    </Portal>
  );
}
