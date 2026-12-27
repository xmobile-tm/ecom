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
import type { DollarRate } from '@prisma/client';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

export interface AddRateDialogProps {
  open: boolean;
  onClose: () => void;
  onAdded: () => void;
}

const BOLD_TEXT_SX = { fontWeight: 700, fontSize: 16 };

export default function AddRateDialog({
  open,
  onClose,
  onAdded,
}: AddRateDialogProps) {
  const t = useTranslations();
  const { accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();

  const [name, setName] = useState('');
  const [rate, setRate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (open) {
      setName('');
      setRate('');
      setError(null);
      setSaving(false);
      savingRef.current = false;
    }
  }, [open]);

  const trimmedName = name.trim();
  const parsedRate = parseFloat(rate);
  const isValid =
    trimmedName !== '' && Number.isFinite(parsedRate) && parsedRate > 0;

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
      const { success } = await fetchWithCreds<DollarRate>({
        accessToken: accessToken ?? '',
        path: '/api/prices/rate',
        method: 'POST',
        body: {
          name: trimmedName,
          rate: parsedRate,
        },
      });

      if (success) {
        onAdded();
        onClose();
        setName('');
        setRate('');
        setError(null);
      } else {
        setError(t('rateCreateFailed'));
      }
    } catch {
      setError(t('rateCreateFailed'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={handleClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ fontWeight: 700, fontSize: 20 }}>
        {t('addRate')}
      </DialogTitle>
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
            fullWidth
            InputLabelProps={{ sx: BOLD_TEXT_SX }}
            InputProps={{ sx: BOLD_TEXT_SX }}
          />
          <TextField
            label={t('rate')}
            type="number"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            disabled={saving}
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
          variant="contained"
          disabled={!isValid || saving}
          onClick={handleSave}
          sx={{ ...BOLD_TEXT_SX, textTransform: 'none' }}
        >
          {t('save')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
