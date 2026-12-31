import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

import type { SheetRate } from './types';

export interface RenameRateDialogProps {
  rate: SheetRate | null;
  onClose: () => void;
  onRenamed: () => void;
}

const BOLD_TEXT_SX = { fontWeight: 600, fontSize: 16 };

export default function RenameRateDialog({
  rate,
  onClose,
  onRenamed,
}: RenameRateDialogProps) {
  const t = useTranslations();
  const { accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();

  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (rate != null) {
      setName(rate.name);
      setError(null);
    }
  }, [rate]);

  const trimmedName = name.trim();
  const isValid =
    rate != null && trimmedName !== '' && trimmedName !== rate.name;

  const handleClose = () => {
    if (savingRef.current) return;
    onClose();
  };

  const handleSave = async () => {
    if (savingRef.current || !isValid) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);

    try {
      const { success } = await fetchWithCreds({
        accessToken: accessToken ?? '',
        path: '/api/prices/rate',
        method: 'PUT',
        body: { id: rate.id, name: trimmedName },
      });

      if (success) {
        onRenamed();
        onClose();
      } else {
        setError(t('rateRenameFailed'));
      }
    } catch {
      setError(t('rateRenameFailed'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog open={rate != null} onClose={handleClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ fontWeight: 600, fontSize: 20 }}>
        {t('renameRate')}
      </DialogTitle>
      <Box
        component="form"
        onSubmit={(e: React.FormEvent) => {
          e.preventDefault();
          handleSave();
        }}
      >
        <DialogContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
            {error != null && (
              <Alert severity="error" sx={BOLD_TEXT_SX}>
                {error}
              </Alert>
            )}
            <TextField
              label={t('rateName')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={saving}
              autoFocus
              fullWidth
              InputLabelProps={{ sx: BOLD_TEXT_SX }}
              InputProps={{ sx: BOLD_TEXT_SX }}
            />
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button
            onClick={handleClose}
            disabled={saving}
            sx={{ ...BOLD_TEXT_SX, textTransform: 'none' }}
          >
            {t('cancel')}
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={!isValid || saving}
            sx={{ ...BOLD_TEXT_SX, textTransform: 'none' }}
          >
            {t('save')}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
