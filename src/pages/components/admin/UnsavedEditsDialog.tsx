import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from '@mui/material';
import { useTranslations } from 'next-intl';

interface UnsavedEditsDialogProps {
  text: string;
  isSaving: boolean;
  onCancel: () => void;
  onDiscard: () => void;
  onSave: () => void;
}

/** Asks what to do with unsaved row edits before the table moves on. */
export default function UnsavedEditsDialog({
  text,
  isSaving,
  onCancel,
  onDiscard,
  onSave,
}: UnsavedEditsDialogProps) {
  const t = useTranslations();

  return (
    <Dialog open onClose={onCancel}>
      <DialogTitle>{t('paginationUnsavedTitle')}</DialogTitle>
      <DialogContent>
        <DialogContentText>{text}</DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>{t('cancel')}</Button>
        <Button color="error" disabled={isSaving} onClick={onDiscard}>
          {t('discard')}
        </Button>
        <Button variant="contained" disabled={isSaving} onClick={onSave}>
          {t('save')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
