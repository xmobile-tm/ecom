import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { filterPricesByRate } from '@/pages/product/utils';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  TextField,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

import type { SheetPrice, SheetRate } from './types';

export interface EditRateDialogProps {
  rate: SheetRate | null;
  prices: SheetPrice[];
  onClose: () => void;
  onSaved: () => void;
}

const BOLD_TEXT_SX = { fontWeight: 600, fontSize: 16 };
const PLAIN_DECIMAL = /^[0-9]+(\.[0-9]+)?$/;

const parseRate = (text: string): number | null => {
  const trimmed = text.trim();
  if (!PLAIN_DECIMAL.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value > 0 ? value : null;
};

export default function EditRateDialog({
  rate,
  prices,
  onClose,
  onSaved,
}: EditRateDialogProps) {
  const t = useTranslations();
  const { accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();

  const [name, setName] = useState('');
  const [rateText, setRateText] = useState('');
  // How many prices the new rate rewrites; the confirmation shows while set.
  const [confirmCount, setConfirmCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (rate != null) {
      setName(rate.name);
      setRateText(String(rate.rate));
      setConfirmCount(null);
      setError(null);
    }
  }, [rate]);

  const trimmedName = name.trim();
  const parsedRate = parseRate(rateText);
  const nameChanged = rate != null && trimmedName !== rate.name;
  const rateChanged =
    rate != null && parsedRate != null && parsedRate !== rate.rate;
  const isValid =
    rate != null &&
    trimmedName !== '' &&
    parsedRate != null &&
    (nameChanged || rateChanged);

  const handleClose = () => {
    if (savingRef.current) return;
    onClose();
  };

  const send = async () => {
    if (savingRef.current || !isValid) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);

    // A name alone is a rename and reprices nothing. A new rate reprices every
    // price it governs on the server, so the sheet refreshes afterwards.
    const body = rateChanged
      ? {
          id: rate.id,
          rate: parsedRate,
          ...(nameChanged ? { name: trimmedName } : {}),
        }
      : { id: rate.id, name: trimmedName };
    const failedKey = rateChanged ? 'updateRateError' : 'rateRenameFailed';

    try {
      const { success } = await fetchWithCreds({
        accessToken: accessToken ?? '',
        path: '/api/prices/rate',
        method: 'PUT',
        body,
      });

      if (success) {
        onSaved();
        onClose();
      } else {
        setConfirmCount(null);
        setError(t(failedKey));
      }
    } catch {
      setConfirmCount(null);
      setError(t(failedKey));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleSave = () => {
    if (savingRef.current || !isValid) return;
    if (!rateChanged) {
      send();
      return;
    }
    // The default rate moves every price back onto itself, so it counts the
    // whole table, matching the update prices page.
    setConfirmCount(
      rate.isDefault ? prices.length : filterPricesByRate(prices, rate).length,
    );
  };

  const confirming = confirmCount != null && rate != null;

  return (
    <Dialog open={rate != null} onClose={handleClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ fontWeight: 600, fontSize: 20 }}>
        {confirming ? rate.name : t('editRate')}
      </DialogTitle>
      <Box
        component="form"
        onSubmit={(e: React.FormEvent) => {
          e.preventDefault();
          if (confirming) send();
          else handleSave();
        }}
      >
        <DialogContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
            {error != null && (
              <Alert severity="error" sx={BOLD_TEXT_SX}>
                {error}
              </Alert>
            )}
            {confirming ? (
              <DialogContentText sx={BOLD_TEXT_SX}>
                {t(
                  rate.isDefault
                    ? 'confirmDefaultRateRecalculate'
                    : 'confirmRateRecalculate',
                  { count: confirmCount },
                )}
              </DialogContentText>
            ) : (
              <>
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
                <TextField
                  label={t('rate')}
                  type="number"
                  value={rateText}
                  onChange={(e) => setRateText(e.target.value)}
                  disabled={saving}
                  fullWidth
                  inputProps={{ min: 0, step: 'any' }}
                  InputLabelProps={{ sx: BOLD_TEXT_SX }}
                  InputProps={{ sx: BOLD_TEXT_SX }}
                />
              </>
            )}
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button
            onClick={confirming ? () => setConfirmCount(null) : handleClose}
            disabled={saving}
            sx={{ ...BOLD_TEXT_SX, textTransform: 'none' }}
          >
            {t(confirming ? 'back' : 'cancel')}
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
