import PricesBulkTab from '@/pages/admin/prices/bulkUpload/PricesBulkTab';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
} from '@mui/material';
import { useTranslations } from 'next-intl';

export interface UploadDialogProps {
  open: boolean;
  onClose: () => void;
  onApplied: () => void;
}

export default function UploadDialog({
  open,
  onClose,
  onApplied,
}: UploadDialogProps) {
  const t = useTranslations();

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontSize: 18, fontWeight: 600 }}>
        {t('uploadPrices')}
      </DialogTitle>
      <DialogContent
        dividers
        sx={{
          fontSize: 15,
          fontWeight: 600,
          '& .MuiTypography-root, & .MuiAlert-message, & .MuiTableCell-root, & .MuiButton-root, & .MuiChip-root':
            {
              fontSize: 15,
              fontWeight: 600,
            },
        }}
      >
        <PricesBulkTab onApplied={onApplied} />
      </DialogContent>
      <DialogActions>
        <Button
          onClick={onClose}
          sx={{ textTransform: 'none', fontSize: 15, fontWeight: 600 }}
        >
          {t('close')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
