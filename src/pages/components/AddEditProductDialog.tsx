import { isHelperGrade } from '@/lib/roles';
import ProductImagesEditor, {
  isValidUrl,
  ProductImage,
  productImagesPayload,
} from '@/pages/components/ProductImagesEditor';
import TikTokIcon from '@/pages/components/TikTokIcon';
import { fetchBrands, fetchColors, fetchPrices } from '@/pages/lib/apis';
import { isHelperRefusal, isSentForApproval } from '@/pages/lib/helperRefusal';
import { serverMessageKey } from '@/pages/lib/serverMessageKey';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { groupColorsByBrand } from '@/pages/lib/colorGroups';
import { displayPriceOf } from '@/pages/lib/priceDisplay';
import {
  curlyBracketRegex,
  squareBracketRegex,
  defaultProductDescCh,
  defaultProductDescEn,
  defaultProductDescRu,
  defaultProductDescTk,
  defaultProductDescTr,
} from '@/pages/lib/constants';

import { useFetchWithCreds } from '@/pages/lib/fetch';
import { getProductMediaUrl } from '@/pages/lib/mediaUrls';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { usePrevProductContext } from '@/pages/lib/PrevProductContext';
import { useProductContext } from '@/pages/lib/ProductContext';
import {
  AddEditProductProps,
  ExtendedCategory,
  PriceWithOwner,
} from '@/pages/lib/types';
import useBrandOptions from '@/pages/components/admin/approvals/useBrandOptions';
import useWaitingNewThings, {
  mergeWaitingNewThings,
  WaitingNewThing,
} from '@/pages/components/admin/approvals/useWaitingNewThings';
import useWaitingPictures from '@/pages/components/admin/approvals/useWaitingPictures';
import useWaitingSuggestions from '@/pages/components/admin/approvals/useWaitingSuggestions';
import { WaitingSuggestionsView } from '@/pages/components/admin/approvals/WaitingSuggestionsNote';
import { useUserContext } from '@/pages/lib/UserContext';
import {
  addEditBrand,
  addEditProduct,
  deleteBrand,
  parseName,
} from '@/pages/lib/utils';
import { addEditProductDialogClasses } from '@/styles/classMaps/components/addEditProductDialog';
import {
  Check,
  Close,
  DeleteOutlined,
  Edit,
  Instagram,
  YouTube,
} from '@mui/icons-material';
import CancelIcon from '@mui/icons-material/Cancel';
import RadioButtonCheckedIcon from '@mui/icons-material/RadioButtonChecked';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import { LoadingButton } from '@mui/lab';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogContent,
  FormControlLabel,
  IconButton,
  ListSubheader,
  MenuItem,
  Select,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import type { Color, Product } from '@prisma/client';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';

interface AddEditProductDialogProps {
  handleClose: () => void;
  args: AddEditProductProps;
  snackbarErrorHandler?: (message: string) => void;
  setProduct?: (product: Product) => void;
}

const liveImages = (urls: string[] | undefined): ProductImage[] =>
  (urls ?? []).map((imageUrl, index) => ({
    key: `existing-${index}`,
    kind: 'existing',
    stored: imageUrl,
    src: isValidUrl(imageUrl)
      ? imageUrl
      : getProductMediaUrl('original', imageUrl) ?? imageUrl,
  }));

/** A Helper's waiting new price as the pickers' own rows are shaped. */
function waitingPriceOption({ id, label, value }: WaitingNewThing) {
  const fields = (value ?? {}) as Record<string, string | null | undefined>;
  return {
    id,
    name: label,
    price: fields.price ?? '',
    // Left open, the manat figure is worked out at approval.
    priceInTmt: fields.priceInTmt ?? '',
    displayPriceTmt: fields.displayPriceTmt ?? null,
    salePriceTmt: fields.salePriceTmt ?? null,
    outOfStockAt: null,
    categoryId: fields.categoryId ?? null,
    productId: fields.productId ?? null,
  } as PriceWithOwner;
}

// Searchable price dropdown: a Select with a filter box pinned to the top of
// the menu. Used for both the base price and per-variant prices.
//
// The options are every price in the product's category plus every price left
// uncategorized. A price another product already owns is listed but not
// selectable — saving the product would refuse it anyway, and showing it with the owner's name answers "why isn't the price I
// just made showing up" far better than hiding it does.
function PriceSelect({
  value,
  onChange,
  priceOptions,
  ownProductId,
  locale,
  blocked = false,
  onBlockedOpen,
  sx,
}: {
  value: string; // selected priceId, or '' for none
  onChange: (priceId: string) => void;
  priceOptions: PriceWithOwner[];
  /** The product being edited; its own prices stay selectable. */
  ownProductId?: string;
  locale: string;
  /** No category picked yet, so there is no list to offer. */
  blocked?: boolean;
  onBlockedOpen?: () => void;
  sx?: object;
}) {
  const t = useTranslations();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const filtered = priceOptions.filter((p) =>
    `${p.name} ${p.priceInTmt} ${displayPriceOf(p)}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );

  // Null when the price is free to take (unowned, or owned by this product).
  const takenBy = (price: PriceWithOwner) =>
    price.product != null && price.product.id !== ownProductId
      ? parseName(price.product.name, locale)
      : null;

  // A waiting price may have no manat figure yet; its dollars are shown then.
  const amountOf = (price: PriceWithOwner) => {
    const tmt = displayPriceOf(price);
    return tmt ? `${tmt} ${t('manat')}` : `$${price.price}`;
  };

  return (
    <Select
      size="small"
      displayEmpty
      value={value}
      sx={sx}
      open={open}
      onOpen={() => {
        // Refusing to open is the whole point: the list is category-scoped, so
        // without a category there is nothing meaningful to show.
        if (blocked) {
          onBlockedOpen?.();
          return;
        }
        setOpen(true);
      }}
      onChange={(e) => onChange(e.target.value)}
      onClose={() => {
        setOpen(false);
        setSearch('');
      }}
      MenuProps={{
        autoFocus: false,
        PaperProps: { style: { maxHeight: 320 } },
      }}
      renderValue={(selected) => {
        const p = priceOptions.find((o) => o.id === selected);
        return p ? `${p.name} — ${amountOf(p)}` : <em>{t('price')}</em>;
      }}
    >
      <ListSubheader sx={{ p: 1 }}>
        <TextField
          size="small"
          autoFocus
          fullWidth
          placeholder={t('search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            // Let the menu handle Escape; swallow the rest so the Select's
            // built-in type-ahead doesn't hijack typing.
            if (e.key !== 'Escape') e.stopPropagation();
          }}
        />
      </ListSubheader>
      <MenuItem value="">
        <em>{t('price')}</em>
      </MenuItem>
      {filtered.map((priceOpt) => {
        const owner = takenBy(priceOpt);
        return (
          <MenuItem
            value={priceOpt.id}
            key={priceOpt.id}
            disabled={owner != null}
          >
            {priceOpt.name} — {amountOf(priceOpt)}
            {owner != null && ` (${t('takenBy')} ${owner})`}
          </MenuItem>
        );
      })}
      {filtered.length === 0 && (
        <MenuItem disabled>{t('noPricesInCategory')}</MenuItem>
      )}
    </Select>
  );
}

function FormCard({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <Box
      sx={{
        bgcolor: 'background.paper',
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 2,
        p: 2,
        display: 'flex',
        flexDirection: 'column',
        gap: 1.5,
      }}
    >
      {title && (
        <Typography variant="subtitle1" fontWeight={600}>
          {title}
        </Typography>
      )}
      {children}
    </Box>
  );
}

export default function AddEditProductDialog({
  handleClose,
  args: {
    description,
    dialogType,
    id,
    imageUrls,
    name,
    price,
    tags: initTags,
    videoUrls: initVideoUrls,
    categoryId: initCategoryId,
    brandId: initBrandId,
    isOutOfStock: initIsOutOfStock,
    isRecommended: initIsRecommended,
  },
  snackbarErrorHandler,
  setProduct,
}: AddEditProductDialogProps) {
  const [loading, setLoading] = useState(false);
  const { setProducts, setSelectedProduct } = useProductContext();
  const { categories, selectedCategoryId } = useCategoryContext();
  const { setPrevCategory, setPrevProducts } = usePrevProductContext();
  const { user, accessToken } = useUserContext();
  // Buttons for changes a Helper may ask for stay; the server refuses them.
  // What they can't ask for at all is turned off here.
  const isHelper = isHelperGrade(user?.grade);
  const fetchWithCreds = useFetchWithCreds();

  const t = useTranslations();
  const router = useRouter();
  const platform = usePlatform();

  // `base` is the Helper's waiting suggestion the list started from, if it did:
  // the list, what was dropped from it and the base always belong together.
  const [pictures, setPictures] = useState<{
    base?: string;
    images: ProductImage[];
    deleted: string[];
  }>({ images: [], deleted: [] });
  const productSuggestions = useWaitingSuggestions({
    itemType: 'product',
    ids: dialogType === 'edit' ? id : undefined,
  });
  const waitingPictures = useWaitingPictures({
    data: productSuggestions,
    action: 'product.images',
    itemId: dialogType === 'edit' ? id : undefined,
  });
  const [tags, setTags] = useState<string[]>([]);
  const parsedProductName = JSON.parse(name ?? '{}');
  const parsedProductDescription = JSON.parse(description ?? '{}');
  const [videoUrls, setVideoUrls] = useState<string[]>(initVideoUrls);
  const [categoryId, setCategoryId] = useState(initCategoryId || '');
  const [flattenedCats, setFlattenedCats] = useState<
    { id: string; name: string; level: number }[]
  >([]);
  // A Helper's own new categories and prices can be picked before approval.
  const waitingCategories = useWaitingNewThings('category');
  const waitingPrices = useWaitingNewThings('price');
  const categoryOptions = useMemo(
    () =>
      mergeWaitingNewThings(
        flattenedCats,
        waitingCategories,
        ({ id: waitingId, label }, level) => ({
          id: waitingId,
          name: label,
          level,
        }),
      ),
    [flattenedCats, waitingCategories],
  );

  const [isOutOfStock, setIsOutOfStock] = useState(initIsOutOfStock ?? false);
  const [isRecommended, setIsRecommended] = useState(
    initIsRecommended ?? false,
  );
  const [brands, setBrands] = useState<{ id: string; name: string }[]>([]);
  const [brandId, setBrandId] = useState(initBrandId || '');
  const [brandSearch, setBrandSearch] = useState('');
  const [editingBrandId, setEditingBrandId] = useState<string | null>(null);
  const [editBrandName, setEditBrandName] = useState('');
  const brandSuggestions = useWaitingSuggestions({
    itemType: 'brand',
    ids: 'all',
  });
  const {
    options: brandOptions,
    addSent: addSentBrand,
    forget: forgetBrand,
  } = useBrandOptions(brands, brandSuggestions.cards);

  const [colorOptions, setColorOptions] = useState<Color[]>([]);
  // The pool the pickers offer: every price sitting in the product's own
  // category, plus every price that has no category. Refetched whenever the
  // category changes, because that is what decides which prices are on the
  // table.
  const [categoryPrices, setCategoryPrices] = useState<PriceWithOwner[]>([]);
  // The prices this product owns. A price connected before the product was
  // moved between categories can live outside `categoryPrices`, so the two are
  // merged below rather than one standing in for the other — dropping such a
  // price from the list would strand a base price or variant tag still
  // pointing at it.
  const [connectedPrices, setConnectedPrices] = useState<PriceWithOwner[]>([]);
  const [connectError, setConnectError] = useState('');
  // Base price is stored as "[priceId]" when it references a catalog price, or
  // a legacy literal string. Keep the raw value so an untouched legacy literal
  // is preserved on save; the select only edits the catalog reference.
  const [basePrice, setBasePrice] = useState(price ?? '');
  const basePriceId = basePrice.match(squareBracketRegex)?.[1] ?? '';
  // A legacy product stored a literal price string instead of a "[priceId]" ref.
  // The select only edits catalog refs, so surface the literal (otherwise it
  // renders as a blank field while the hidden input silently keeps the value).
  const legacyLiteralPrice =
    basePrice && !basePrice.match(squareBracketRegex) ? basePrice : '';

  const loadBrands = async () => {
    const data = await fetchBrands();
    setBrands(data);
  };

  useEffect(() => {
    loadBrands();
  }, []);

  useEffect(() => {
    (async () => setColorOptions(await fetchColors()))();
  }, []);

  const colorGroups = useMemo(
    () => groupColorsByBrand(colorOptions, brands, brandId || null),
    [colorOptions, brands, brandId],
  );

  // Waits for the session: the price list is staff only. Keyed on having a token
  // rather than its value, so a silent refresh does not reload the list.
  const hasAccessToken = Boolean(accessToken);

  useEffect(() => {
    if (!hasAccessToken) return;
    (async () => {
      // A product being created has no id yet, so it starts with nothing
      // connected; picks made below are staged and written after it is created.
      // Nor does a Helper's new product that still waits (`new-…`).
      if (id != null && !id.startsWith('new-')) {
        setConnectedPrices(
          await fetchPrices({ accessToken, fetchWithCreds, productId: id }),
        );
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, hasAccessToken]);

  useEffect(() => {
    if (!hasAccessToken) return;
    (async () => {
      setCategoryPrices(
        categoryId
          ? await fetchPrices({ accessToken, fetchWithCreds, categoryId })
          : [],
      );
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryId, hasAccessToken]);

  // What the base-price and variant dropdowns offer.
  const priceOptions = useMemo(() => {
    const merged = new Map(categoryPrices.map((option) => [option.id, option]));
    // Connected wins on collision: it carries this product as the owner, which
    // is what keeps the row selectable rather than greyed out as "taken".
    connectedPrices.forEach((option) => merged.set(option.id, option));
    waitingPrices
      .map(waitingPriceOption)
      // For this category or none, and not meant for another product.
      .filter(
        (option) =>
          !!categoryId &&
          (option.categoryId == null || option.categoryId === categoryId) &&
          (option.productId == null || option.productId === id),
      )
      .forEach((option) => {
        if (!merged.has(option.id)) merged.set(option.id, option);
      });
    return [...merged.values()];
  }, [categoryPrices, connectedPrices, waitingPrices, categoryId, id]);

  // Picking a price only stages it. Ownership is written by the product save,
  // which links the prices the saved tags carry (or the base price, when no
  // tag carries one) and releases the rest, so a wrong pick that is removed
  // again, or a dialog that is cancelled, leaves no link behind. Staging keeps
  // the pick in `priceOptions` as one of this product's own, even when it sits
  // outside the category list. Returns false when the pick cannot be resolved,
  // in which case the caller must leave the reference alone.
  const ensurePriceConnected = (priceId: string): boolean => {
    setConnectError('');
    if (priceId === '') return true;
    if (connectedPrices.some((option) => option.id === priceId)) return true;
    const pick = priceOptions.find((option) => option.id === priceId);
    if (pick == null) return false;
    setConnectedPrices((prev) => [...prev, pick]);
    return true;
  };

  // The pickers are category-scoped, so without a category there is no list to
  // draw. Says so instead of opening an empty menu.
  const pricePickerBlocked = !categoryId;
  const reportPickerBlocked = () => {
    setConnectError(t('selectCategoryFirst'));
  };

  // A variant tag is "<spec> [priceId]{colorId}". Price and color are picked
  // from dropdowns; only the spec text is free-typed.
  const splitTag = (tag: string) => {
    const priceId = tag.match(squareBracketRegex)?.[1] ?? '';
    const colorId = tag.match(curlyBracketRegex)?.[1] ?? '';
    const spec = tag
      .replace(squareBracketRegex, '')
      .replace(curlyBracketRegex, '')
      .replace(/\s+/g, ' ')
      .trim();
    return { spec, priceId, colorId };
  };
  const composeTag = (spec: string, priceId: string, colorId: string) =>
    `${spec.trim()}${priceId ? ` [${priceId}]` : ''}${
      colorId ? `{${colorId}}` : ''
    }`.trim();

  const handleCreateBrand = async () => {
    const trimmedBrandSearch = brandSearch.trim();
    if (!trimmedBrandSearch) return;
    const existing = brandOptions.find(
      (b) => b.name.toLowerCase() === trimmedBrandSearch.toLowerCase(),
    );
    if (existing) {
      setBrandId(existing.id);
      setBrandSearch('');
      return;
    }

    if (!accessToken) {
      snackbarErrorHandler?.('Authentication required');
      return;
    }

    setLoading(true);
    const res = await addEditBrand({
      type: 'add',
      name: trimmedBrandSearch,
      accessToken,
      fetchWithCreds,
    });
    setLoading(false);

    if (res.success && res.data) {
      await loadBrands();
      setBrandId(res.data.id);
      setBrandSearch('');
    } else if (isSentForApproval(res)) {
      const placeholderId = res.data?.placeholderIds?.[0];
      if (placeholderId) {
        addSentBrand(placeholderId, trimmedBrandSearch);
        setBrandId(placeholderId);
      }
      setBrandSearch('');
    } else if (!isHelperRefusal(res)) {
      // Any other refusal of a Helper's is already told, and the draft stays.
      snackbarErrorHandler?.(
        serverMessageKey(res.message) ?? 'createBrandError',
      );
    }
  };

  const handleUpdateBrand = async (brandIdToUpdate: string) => {
    const trimmedEditBrandName = editBrandName.trim();
    if (!trimmedEditBrandName) return;
    if (!accessToken) {
      snackbarErrorHandler?.('Authentication required');
      return;
    }
    setLoading(true);
    const res = await addEditBrand({
      type: 'edit',
      id: brandIdToUpdate,
      name: trimmedEditBrandName,
      accessToken,
      fetchWithCreds,
    });
    setLoading(false);

    if (res.success || isSentForApproval(res)) {
      // A rename that waits for approval leaves the live name.
      if (res.success) await loadBrands();
      setEditingBrandId(null);
      setEditBrandName('');
    } else if (!isHelperRefusal(res)) {
      snackbarErrorHandler?.(
        serverMessageKey(res.message) ?? 'updateBrandError',
      );
    }
  };

  const handleDeleteBrand = async (brand: { id: string; name: string }) => {
    // eslint-disable-next-line no-alert
    if (!window.confirm(t('brandDeleteConfirm', { name: brand.name }))) return;
    if (!accessToken) {
      snackbarErrorHandler?.('Authentication required');
      return;
    }
    setLoading(true);
    const res = await deleteBrand(brand.id, accessToken, fetchWithCreds);
    setLoading(false);
    if (res.success) {
      if (brandId === brand.id) setBrandId('');
      await loadBrands();
    } else if (snackbarErrorHandler) {
      snackbarErrorHandler(
        res.message === 'brandColorsClash'
          ? t('brandColorsClash')
          : res.message || t('deleteBrandError'),
      );
    }
  };

  // Seeds the category when the dialog is opened from a category page without
  // one of its own. An explicit categoryId always wins: every edit passes the
  // product's real category, and browsing to a category beforehand must not
  // silently move the product being edited into it.
  useEffect(() => {
    if (selectedCategoryId == null || initCategoryId != null) return;
    setCategoryId(selectedCategoryId);
  }, [selectedCategoryId, initCategoryId]);

  useEffect(() => {
    if (imageUrls == null || imageUrls.length === 0) return;
    setPictures((prev) =>
      prev.base ? prev : { ...prev, images: liveImages(imageUrls) },
    );
  }, [imageUrls]);

  // A card that disappears by itself leaves the draft: the server then refuses
  // the old base and asks to reload.
  useEffect(() => {
    const base = waitingPictures.suggestionId;
    if (!base) return;
    setPictures({
      base,
      images: waitingPictures.pictures.map(({ stored }, index) => ({
        key: `waiting-${base}-${index}`,
        kind: 'existing',
        stored,
        src: '',
      })),
      deleted: [],
    });
  }, [waitingPictures.suggestionId]);

  // Set when a save was answered "nothing changed", which can mean that it
  // withdrew the suggestion this list is built on.
  const nothingChanged = useRef(false);
  useEffect(() => {
    if (!nothingChanged.current) return;
    nothingChanged.current = false;
    if (pictures.base && !waitingPictures.suggestionId) {
      setPictures({ images: liveImages(imageUrls), deleted: [] });
    }
  }, [productSuggestions.cards]);

  // The waiting pictures' thumbnails arrive one by one.
  const shownImages = pictures.images.map((image) => {
    const waiting =
      image.kind === 'existing' && pictures.base
        ? waitingPictures.pictures.find((p) => p.stored === image.stored)
        : undefined;
    return waiting ? { ...image, ...waiting } : image;
  });

  useEffect(() => {
    setTags(initTags ?? []);
  }, [initTags]);

  useEffect(() => {
    if (initVideoUrls == null || initVideoUrls.length === 0) {
      setVideoUrls(['', '', '']);
    }
  }, [initVideoUrls]);

  useEffect(() => {
    if (categories == null || categories.length === 0) return;
    const queue: { category: ExtendedCategory; level: number }[] = [];
    const flatCats: { id: string; name: string; level: number }[] = [];
    categories.forEach((category) => {
      queue.push({ category, level: 0 });
      while (queue.length > 0) {
        const { category: currCat, level } = queue.pop()!;
        flatCats.push({
          id: currCat.id,
          name: parseName(currCat.name, router.locale),
          level,
        });
        currCat.successorCategories?.forEach((succCat) => {
          queue.push({ category: succCat, level: level + 1 });
        });
      }
    });
    setFlattenedCats(flatCats);
  }, [categories]);

  const filteredBrands = brandOptions.filter((b) =>
    b.name.toLowerCase().includes(brandSearch.toLowerCase()),
  );

  return (
    <>
      <Dialog
        open
        fullScreen
        // Every button of the form is big enough for a thumb.
        sx={{
          '& .MuiButton-root, & .MuiIconButton-root': {
            minWidth: 44,
            minHeight: 44,
          },
        }}
        onClose={handleClose}
        component="form"
        onSubmit={async (event) => {
          event.preventDefault();
          // The API rejects an unknown category, so catch the empty pick here
          // and say why instead of surfacing a "category not found" error.
          if (!categoryId) {
            if (snackbarErrorHandler) snackbarErrorHandler('categoryRequired');
            return;
          }
          if (!brandId) {
            if (snackbarErrorHandler) snackbarErrorHandler('brandRequired');
            return;
          }

          setLoading(true);

          try {
            const formData = new FormData(
              event.currentTarget as unknown as HTMLFormElement,
            );

            const imagesPayload = productImagesPayload(pictures.images);
            const updatedProduct = await addEditProduct({
              formJson: Object.fromEntries(formData.entries()),
              categoryId,
              brandId,
              setProducts,
              setPrevProducts,
              setPrevCategory,
              productImageFiles: imagesPayload.files,
              productImageUrls: imagesPayload.pastedUrls,
              imageOrder: imagesPayload.order,
              deleteImageUrls: pictures.deleted,
              imagesBase: pictures.base,
              type: dialogType,
              tags,
              videoUrls,
              selectedProductId: id,
              isOutOfStock,
              // Only an actual flip is sent, so saving other fields can't
              // undo a change made on the recommended screen meanwhile.
              isRecommended:
                isRecommended === (initIsRecommended ?? false)
                  ? undefined
                  : isRecommended,
              accessToken,
            });
            setSelectedProduct(updatedProduct);
            if (setProduct) {
              setProduct(updatedProduct);
            }
          } catch (error: any) {
            setLoading(false);
            // A Helper's change now waits: the form is done with, and the admin
            // layout says it is not live yet.
            if (isSentForApproval(error)) {
              handleClose();
              return;
            }
            // Any other answer to a Helper is told too, and the draft stays.
            if (isHelperRefusal(error)) {
              if (error.message === 'helperNothingChanged') {
                nothingChanged.current = true;
              }
              return;
            }
            const fallback =
              dialogType === 'add' ? 'createProductError' : 'editProductError';
            snackbarErrorHandler?.(
              serverMessageKey(error.message) ??
                ((!isHelper && error.message) || fallback),
            );
            return;
          }

          setLoading(false);
          handleClose();
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            // On a phone the buttons go under a long title, not off screen.
            flexWrap: 'wrap',
            gap: 1,
            px: { xs: 1.5, md: 3 },
            py: 1.5,
            bgcolor: 'background.paper',
            borderBottom: '1px solid',
            borderColor: 'divider',
          }}
        >
          <Typography variant="h6" component="h2">
            {dialogType === 'add' ? t('addNewProduct') : t('editProduct')}
          </Typography>
          <Box sx={{ display: 'flex', gap: 1, ml: 'auto' }}>
            <Button variant="outlined" color="error" onClick={handleClose}>
              {t('cancel')}
            </Button>
            <LoadingButton loading={loading} variant="contained" type="submit">
              {t('submit')}
            </LoadingButton>
          </Box>
        </Box>
        <DialogContent sx={{ p: { xs: 1, md: 3 }, bgcolor: '#f4f5f7' }}>
          {/* The product's own waiting changes and those of its prices. */}
          <WaitingSuggestionsView
            data={productSuggestions}
            onWithdrawn={(card) => {
              // The new product itself: there is nothing left to edit.
              if (card.action === 'product.create' && card.itemId === id) {
                handleClose();
                return;
              }
              if (card.id !== pictures.base) return;
              setPictures({ images: liveImages(imageUrls), deleted: [] });
            }}
            sx={{ maxWidth: 1400, mx: 'auto', mb: 2 }}
          />
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: {
                xs: 'minmax(0, 1fr)',
                lg: 'minmax(0, 1fr) 380px',
              },
              gap: 2,
              alignItems: 'start',
              maxWidth: 1400,
              mx: 'auto',
            }}
          >
            <Box
              sx={{
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                minWidth: 0,
              }}
            >
              <FormCard title={`${t('productName')} *`}>
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
                    gap: 2,
                  }}
                >
                  <TextField
                    label={t('inRussian')}
                    name="productNameInRussian"
                    className="w-full"
                    defaultValue={parsedProductName.ru ?? ''}
                  />
                  <TextField
                    label={t('inTurkmen')}
                    name="productNameInTurkmen"
                    className="w-full"
                    defaultValue={parsedProductName.tk ?? ''}
                  />
                  <TextField
                    label={t('inTurkish')}
                    name="productNameInTurkish"
                    className="w-full"
                    defaultValue={parsedProductName.tr ?? ''}
                  />
                  <TextField
                    label={t('inCharjov')}
                    name="productNameInCharjov"
                    className="w-full"
                    defaultValue={parsedProductName.ch ?? ''}
                  />
                  <TextField
                    label={`${t('inEnglish')} *`}
                    name="productNameInEnglish"
                    required
                    className="w-full"
                    defaultValue={parsedProductName.en ?? ''}
                  />
                </Box>
              </FormCard>

              <FormCard>
                {/* Not before it is known which list to show: a change made
                to the live one meanwhile would be replaced. */}
                {waitingPictures.status === 'loading' && (
                  <Box display="flex" justifyContent="center" p={3}>
                    <CircularProgress />
                  </Box>
                )}
                {waitingPictures.status === 'failed' && (
                  <Alert
                    severity="error"
                    action={
                      <Button
                        color="inherit"
                        onClick={waitingPictures.retry}
                        sx={{ minHeight: 44 }}
                      >
                        {t('tryAgain')}
                      </Button>
                    }
                  >
                    {t('waitingPicturesLoadError')}
                  </Alert>
                )}
                {waitingPictures.status === 'ready' && (
                  <>
                    {pictures.base && (
                      <Alert severity="warning">
                        {t('waitingPicturesNote')}
                      </Alert>
                    )}
                    <ProductImagesEditor
                      images={shownImages}
                      onChange={(images) =>
                        setPictures((prev) => ({ ...prev, images }))
                      }
                      onRemoveExisting={(stored) =>
                        setPictures((prev) => ({
                          ...prev,
                          deleted: [...prev.deleted, stored],
                        }))
                      }
                    />
                  </>
                )}
              </FormCard>

              <FormCard title={t('productDescription')}>
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
                    gap: 2,
                  }}
                >
                  <TextField
                    label={t('inRussian')}
                    type="text"
                    name="productDescriptionInRussian"
                    multiline
                    minRows={4}
                    className={
                      addEditProductDialogClasses.textField.description[
                        platform
                      ]
                    }
                    placeholder={defaultProductDescRu}
                    InputLabelProps={{ shrink: true }}
                    defaultValue={parsedProductDescription.ru}
                  />
                  <TextField
                    label={t('inTurkmen')}
                    type="text"
                    name="productDescriptionInTurkmen"
                    multiline
                    minRows={4}
                    className={
                      addEditProductDialogClasses.textField.description[
                        platform
                      ]
                    }
                    placeholder={defaultProductDescTk}
                    InputLabelProps={{ shrink: true }}
                    defaultValue={parsedProductDescription.tk}
                  />
                  <TextField
                    label={t('inTurkish')}
                    type="text"
                    name="productDescriptionInTurkish"
                    multiline
                    minRows={4}
                    className={
                      addEditProductDialogClasses.textField.description[
                        platform
                      ]
                    }
                    placeholder={defaultProductDescTr}
                    InputLabelProps={{ shrink: true }}
                    defaultValue={parsedProductDescription.tr}
                  />
                  <TextField
                    label={t('inCharjov')}
                    type="text"
                    name="productDescriptionInCharjov"
                    multiline
                    minRows={4}
                    className={
                      addEditProductDialogClasses.textField.description[
                        platform
                      ]
                    }
                    placeholder={defaultProductDescCh}
                    InputLabelProps={{ shrink: true }}
                    defaultValue={parsedProductDescription.ch}
                  />
                  <TextField
                    label={t('inEnglish')}
                    type="text"
                    name="productDescriptionInEnglish"
                    multiline
                    minRows={4}
                    className={
                      addEditProductDialogClasses.textField.description[
                        platform
                      ]
                    }
                    placeholder={defaultProductDescEn}
                    InputLabelProps={{ shrink: true }}
                    defaultValue={parsedProductDescription.en}
                  />
                </Box>
              </FormCard>

              <FormCard title={t('productVideo')}>
                <Box className="flex flex-col gap-2">
                  {/* TODO: consider adding videoUrls dynamically (not fixed amount) */}
                  {videoUrls?.map((videoUrl, index) => (
                    <Box className="flex" key={`video-${index}`}>
                      <Box
                        className={addEditProductDialogClasses.box.flex.inline}
                      >
                        {(() => {
                          if (index === 0) return <TikTokIcon />;
                          if (index === 1)
                            return <Instagram className="text-black" />;
                          return <YouTube className="text-black" />;
                        })()}
                      </Box>
                      <TextField
                        type="text"
                        name={`videoUrl${index}`}
                        className="w-full"
                        value={videoUrl}
                        onChange={(event) => {
                          const newVideoUrls = [...videoUrls];
                          newVideoUrls[index] = event.currentTarget.value;
                          setVideoUrls(newVideoUrls);
                        }}
                      />
                    </Box>
                  ))}
                </Box>
              </FormCard>

              <FormCard title={t('tags')}>
                <Box className="flex flex-col gap-2">
                  {tags.map((tag, index) => {
                    const { spec, priceId, colorId } = splitTag(tag);
                    return (
                      <Box
                        className="flex flex-row flex-wrap items-center gap-2"
                        key={index}
                      >
                        <TextField
                          type="text"
                          name={`tag${index}`}
                          placeholder={t('tags')}
                          className={
                            addEditProductDialogClasses.textField.usual[
                              platform
                            ]
                          }
                          value={spec}
                          onChange={(event) => {
                            const newTags = [...tags];
                            newTags[index] = composeTag(
                              event.currentTarget.value,
                              priceId,
                              colorId,
                            );
                            setTags(newTags);
                          }}
                        />
                        <PriceSelect
                          value={priceId}
                          onChange={(selectedId) => {
                            if (!ensurePriceConnected(selectedId)) return;
                            const newTags = [...tags];
                            newTags[index] = composeTag(
                              spec,
                              selectedId,
                              colorId,
                            );
                            setTags(newTags);
                          }}
                          priceOptions={priceOptions}
                          ownProductId={id}
                          locale={router.locale ?? 'tk'}
                          blocked={pricePickerBlocked}
                          onBlockedOpen={reportPickerBlocked}
                          sx={{ minWidth: 150 }}
                        />
                        <Select
                          size="small"
                          displayEmpty
                          value={colorId}
                          sx={{ minWidth: 130 }}
                          onChange={(event) => {
                            const newTags = [...tags];
                            newTags[index] = composeTag(
                              spec,
                              priceId,
                              event.target.value,
                            );
                            setTags(newTags);
                          }}
                        >
                          <MenuItem value="">
                            <em>{t('color')}</em>
                          </MenuItem>
                          {colorGroups.flatMap((group) => [
                            <ListSubheader key={`brand-${group.brandId ?? ''}`}>
                              {group.brandName ?? t('noBrand')}
                            </ListSubheader>,
                            ...group.colors.map((color) => (
                              <MenuItem value={color.id} key={color.id}>
                                <Box className="flex flex-row items-center gap-2">
                                  <Box
                                    sx={{
                                      width: 16,
                                      height: 16,
                                      borderRadius: '50%',
                                      border: '1px solid #ccc',
                                      backgroundColor: color.hex,
                                    }}
                                  />
                                  {color.name}
                                </Box>
                              </MenuItem>
                            )),
                          ])}
                        </Select>
                        <IconButton
                          onClick={() =>
                            setTags(tags.filter((_, i) => i !== index))
                          }
                        >
                          <CancelIcon fontSize="medium" color="error" />
                        </IconButton>
                      </Box>
                    );
                  })}
                  <Box className={addEditProductDialogClasses.box.flex.rowEnd}>
                    <Button
                      variant="outlined"
                      onClick={() => setTags([...tags, ''])}
                    >
                      {t('add')}
                    </Button>
                  </Box>
                </Box>
              </FormCard>
            </Box>

            <Box
              sx={{
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                minWidth: 0,
              }}
            >
              <FormCard title={`${t('category')} *`}>
                {/* Always rendered: a product added from a page with no category
                of its own (the products overview) has nothing to inherit, so
                the category has to be pickable here. */}
                <Select
                  value={categoryId}
                  displayEmpty
                  onChange={(e) => {
                    setCategoryId(e.target.value);
                  }}
                >
                  <MenuItem value="" disabled>
                    {t('selectCategory')}
                  </MenuItem>
                  {categoryOptions.map((cat) => (
                    <MenuItem value={cat.id} key={cat.id}>
                      {cat.name}
                    </MenuItem>
                  ))}
                </Select>
              </FormCard>

              <FormCard title={t('price')}>
                <PriceSelect
                  value={basePriceId}
                  onChange={(selectedId) => {
                    if (!ensurePriceConnected(selectedId)) return;
                    setBasePrice(selectedId ? `[${selectedId}]` : '');
                  }}
                  priceOptions={priceOptions}
                  ownProductId={id}
                  locale={router.locale ?? 'tk'}
                  blocked={pricePickerBlocked}
                  onBlockedOpen={reportPickerBlocked}
                  sx={{ minWidth: 200 }}
                />
                {legacyLiteralPrice && (
                  <Typography
                    variant="caption"
                    color="textSecondary"
                    sx={{ display: 'block', mt: 0.5 }}
                  >
                    {t('price')}: {legacyLiteralPrice}
                  </Typography>
                )}
                {pricePickerBlocked && (
                  <Typography
                    variant="caption"
                    color="warning.main"
                    sx={{ display: 'block', mt: 0.5 }}
                  >
                    {t('selectCategoryFirst')}
                  </Typography>
                )}
                <input type="hidden" name="price" value={basePrice} />
                {/* Prices are linked by saving the product, so there is no list
                to manage here — only a picker that refused to open needs
                saying out loud. */}
                {connectError && (
                  <Typography
                    variant="caption"
                    color="error"
                    className="w-full"
                  >
                    {connectError}
                  </Typography>
                )}
                <FormControlLabel
                  control={
                    <Switch
                      checked={isOutOfStock}
                      onChange={(e) => setIsOutOfStock(e.target.checked)}
                      color="error"
                    />
                  }
                  label={t('outOfStock')}
                />
                {/* Turning it on adds the product to the end of the home page's
                recommended row; the order is set on the recommended screen. */}
                <FormControlLabel
                  control={
                    <Switch
                      checked={isRecommended}
                      disabled={isHelper}
                      onChange={(e) => setIsRecommended(e.target.checked)}
                    />
                  }
                  label={t('recommended')}
                />
              </FormCard>

              <FormCard title={t('brand')}>
                {/* Brands are created and renamed right here. */}
                <WaitingSuggestionsView
                  data={brandSuggestions}
                  onWithdrawn={(card) => {
                    if (card.action !== 'brand.create') return;
                    forgetBrand(card.itemId);
                    if (brandId === card.itemId) setBrandId('');
                  }}
                  sx={{ mb: 1 }}
                />
                <Box display="flex" gap={1} mb={1}>
                  <TextField
                    fullWidth
                    size="small"
                    placeholder={t('brandSearchPlaceholder')}
                    value={brandSearch}
                    onChange={(e) => setBrandSearch(e.target.value)}
                  />
                  <Button
                    variant="contained"
                    onClick={handleCreateBrand}
                    disabled={!brandSearch}
                  >
                    {t('add') || 'Add'}
                  </Button>
                </Box>
                <Box
                  sx={{
                    border: '1px solid #ccc',
                    borderRadius: 1,
                    maxHeight: 200,
                    overflowY: 'auto',
                  }}
                >
                  {filteredBrands.length === 0 && (
                    <Typography
                      variant="body2"
                      color="textSecondary"
                      sx={{ p: 2, textAlign: 'center' }}
                    >
                      {t('noBrands')}
                    </Typography>
                  )}
                  {filteredBrands.map((brand) => (
                    <Box
                      key={brand.id}
                      display="flex"
                      alignItems="center"
                      justifyContent="space-between"
                      p={1}
                      sx={{
                        bgcolor:
                          brandId === brand.id
                            ? 'rgba(25, 118, 210, 0.08)'
                            : 'transparent',
                        '&:hover': {
                          bgcolor: 'rgba(0, 0, 0, 0.04)',
                        },
                      }}
                    >
                      {editingBrandId === brand.id ? (
                        // Edit Mode
                        <Box
                          display="flex"
                          alignItems="center"
                          gap={1}
                          flex={1}
                        >
                          <TextField
                            size="small"
                            fullWidth
                            value={editBrandName}
                            onChange={(e) => setEditBrandName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleUpdateBrand(brand.id);
                              }
                            }}
                          />
                          <IconButton
                            onClick={() => handleUpdateBrand(brand.id)}
                          >
                            <Check color="primary" />
                          </IconButton>
                          <IconButton onClick={() => setEditingBrandId(null)}>
                            <Close />
                          </IconButton>
                        </Box>
                      ) : (
                        // Display Mode
                        <>
                          <Box
                            display="flex"
                            alignItems="center"
                            gap={1}
                            flex={1}
                            onClick={() => setBrandId(brand.id)}
                            sx={{ cursor: 'pointer' }}
                          >
                            {brandId === brand.id ? (
                              <RadioButtonCheckedIcon
                                color="primary"
                                fontSize="small"
                              />
                            ) : (
                              <RadioButtonUncheckedIcon
                                color="action"
                                fontSize="small"
                              />
                            )}
                            <Typography
                              sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
                            >
                              {brand.label}
                            </Typography>
                          </Box>
                          <Box>
                            <IconButton
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingBrandId(brand.id);
                                setEditBrandName(brand.name);
                              }}
                            >
                              <Edit fontSize="small" />
                            </IconButton>
                            {!isHelper && (
                              <IconButton
                                aria-label={t('delete')}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteBrand(brand);
                                }}
                              >
                                <DeleteOutlined
                                  fontSize="small"
                                  color="error"
                                />
                              </IconButton>
                            )}
                          </Box>
                        </>
                      )}
                    </Box>
                  ))}
                </Box>
              </FormCard>
            </Box>
          </Box>
        </DialogContent>
      </Dialog>
    </>
  );
}
