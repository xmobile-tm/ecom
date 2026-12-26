import AddEditProductDialog from '@/pages/components/AddEditProductDialog';
import { fetchProducts } from '@/pages/lib/apis';
import { squareBracketRegex } from '@/pages/lib/constants';
import type { AddEditProductProps, SnackbarProps } from '@/pages/lib/types';
import { Alert, Backdrop, CircularProgress, Snackbar } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

/**
 * The product edit form for admin screens that only know a product's id.
 * Render `editDialog` once on the page; `onClose` runs when the form closes,
 * saved or cancelled, so the page can reload what it shows.
 */
export default function useEditProductDialog(onClose: () => void) {
  const t = useTranslations();
  const [args, setArgs] = useState<AddEditProductProps>({
    open: false,
    imageUrls: [],
  });
  const [snackbarOpen, setSnackbarOpen] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState<SnackbarProps>();

  const [loading, setLoading] = useState(false);
  // Only the answer to the latest tap may touch the form.
  const latestRequest = useRef(0);

  const notifyError = (message: string) => {
    setSnackbarOpen(true);
    setSnackbarMessage({ message, severity: 'error' });
  };

  // Fetched without a `locale`: the form needs the raw multi-language record.
  const openEditDialog = async (productId: string) => {
    latestRequest.current += 1;
    const request = latestRequest.current;
    setLoading(true);
    try {
      const product = (await fetchProducts({ productId }))?.[0];
      if (request !== latestRequest.current) return;
      if (product == null) {
        notifyError('fetchProductsError');
        return;
      }
      setArgs({
        open: true,
        id: product.id,
        dialogType: 'edit',
        name: product.name,
        description: product.description,
        imageUrls: product.imgUrls,
        // Stored as "[priceId]{value}" — the form edits the reference only.
        price: product.price?.match(squareBracketRegex)?.[0] ?? product.price,
        tags: product.tags,
        videoUrls: product.videoUrls,
        brandId: product.brandId,
        categoryId: product.categoryId,
        isOutOfStock: product.outOfStockAt != null,
        isRecommended: product.recommendedOrder != null,
      });
    } catch (error) {
      if (request !== latestRequest.current) return;
      console.error(error);
      // The API's answer for a product that was deleted in the meantime.
      if ((error as Error).message === "Couldn't find the product") {
        notifyError('adminProductDeleted');
        onClose();
      } else {
        notifyError('serverError');
      }
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  };

  const editDialog = (
    <>
      {/* Covers the cards while loading; a tap on it gives up waiting. */}
      <Backdrop
        open={loading}
        data-testid="edit-product-loading"
        sx={{ zIndex: (theme) => theme.zIndex.modal }}
        onClick={() => {
          latestRequest.current += 1;
          setLoading(false);
        }}
      >
        <CircularProgress sx={{ color: '#fff' }} />
      </Backdrop>
      {args.open && (
        <AddEditProductDialog
          key={args.id}
          args={args}
          snackbarErrorHandler={notifyError}
          handleClose={() => {
            setArgs({ open: false, imageUrls: [] });
            onClose();
          }}
        />
      )}
      <Snackbar
        open={snackbarOpen}
        autoHideDuration={6000}
        onClose={() => setSnackbarOpen(false)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity={snackbarMessage?.severity} variant="filled">
          {snackbarMessage?.message && t(snackbarMessage.message)}
        </Alert>
      </Snackbar>
    </>
  );

  return { openEditDialog, editDialog };
}
