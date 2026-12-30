import {
  HelperNotice,
  subscribeHelperRefusal,
} from '@/pages/lib/helperRefusal';
import { fontClassName } from '@/styles/theme';
import { Alert, Portal, Snackbar } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

/** Tells a Helper what became of a change: it is never live right away. */
export default function HelperRefusalSnackbar() {
  const t = useTranslations();
  const [notice, setNotice] = useState<HelperNotice | null>(null);
  // Remounts the snackbar, so that each new refusal gets the full time.
  const [count, setCount] = useState(0);

  useEffect(
    () =>
      subscribeHelperRefusal((next) => {
        setCount((prev) => prev + 1);
        setNotice(next);
      }),
    [],
  );

  if (notice == null) return null;

  return (
    // In the body, added after any open dialog, so the dialog does not hide it
    // from screen readers. At the top: screens put their own toasts at the bottom.
    <Portal>
      <Snackbar
        key={count}
        open
        autoHideDuration={8000}
        onClose={(_, reason) => {
          if (reason !== 'clickaway') setNotice(null);
        }}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
        sx={{ zIndex: (theme) => theme.zIndex.tooltip + 2 }}
      >
        <Alert
          severity={notice.severity}
          variant="filled"
          onClose={() => setNotice(null)}
          className={fontClassName.className}
          sx={{ width: '100%', alignItems: 'center' }}
        >
          {t(notice.key, notice.values)}
        </Alert>
      </Snackbar>
    </Portal>
  );
}
