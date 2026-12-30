import { canViewAdminPanel, isHelperGrade } from '@/lib/roles';
import BASE_URL from '@/lib/ApiEndpoints';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import useBrandOptions from '@/pages/components/admin/approvals/useBrandOptions';
import useWaitingNewThings, {
  mergeWaitingNewThings,
} from '@/pages/components/admin/approvals/useWaitingNewThings';
import useWaitingSuggestions from '@/pages/components/admin/approvals/useWaitingSuggestions';
import WaitingSuggestionsNote, {
  WaitingSuggestionsView,
} from '@/pages/components/admin/approvals/WaitingSuggestionsNote';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import DeleteConfirmPanel, {
  deleteOutcome,
} from '@/pages/components/admin/DeleteConfirmPanel';
import MoveProductsBar from '@/pages/components/admin/MoveProductsBar';
import TablePaginationBar from '@/pages/components/admin/TablePaginationBar';
import UnsavedEditsDialog from '@/pages/components/admin/UnsavedEditsDialog';
import { useTablePagination } from '@/pages/components/admin/useTablePagination';
import AddEditProductDialog from '@/pages/components/AddEditProductDialog';
import { AdminProductListItem } from '@/pages/api/product/admin-list.page';
import {
  isHelperRefusal,
  isSentForApproval,
  reportHelperRefusal,
} from '@/pages/lib/helperRefusal';
import { serverMessageKey } from '@/pages/lib/serverMessageKey';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { fetchBrands, fetchProducts } from '@/pages/lib/apis';
import {
  RECOMMENDED_FULL_MESSAGE,
  squareBracketRegex,
} from '@/pages/lib/constants';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import {
  AddEditProductProps,
  BrandProps,
  ResponseApi,
  SnackbarProps,
} from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { addEditBrand, deleteProduct, parseName } from '@/pages/lib/utils';
import SelectCell from '@/pages/product/components/SelectCell';
import {
  categoryMenuItems,
  flattenCategories,
} from '@/pages/product/components/categoryOptions';
import {
  buildProductEditFields,
  filterOverviewProducts,
  NO_BRAND_FILTER,
  OverviewSortKey,
  ProductEdit,
  resolveBrandSelection,
  sortOverviewProducts,
} from '@/pages/admin/productsLib';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import EditIcon from '@mui/icons-material/Edit';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Snackbar,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { Product } from '@prisma/client';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useMemo, useState } from 'react';

export const getServerSideProps = adminServerSideProps();

// As MAX_PRODUCTS_PER_MOVE of the move route, which is server code.
const MAX_SELECTED = 50;

// Admin view over products and the prices connected to each: browse, filter by
// stock, add a product, edit one, and manage its price connections — without
// hunting for it in the storefront grid.
export default function ProductsOverview() {
  const router = useRouter();
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const t = useTranslations();
  const { user, accessToken } = useUserContext();
  const { categories } = useCategoryContext();
  const fetchWithCreds = useFetchWithCreds();
  const isHelper = isHelperGrade(user?.grade);

  const [products, setProducts] = useState<AdminProductListItem[]>([]);
  const [brands, setBrands] = useState<{ id: string; name: string }[]>([]);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [brandFilter, setBrandFilter] = useState('');
  const [outOfStockOnly, setOutOfStockOnly] = useState(false);
  const [recommendedOnly, setRecommendedOnly] = useState(false);
  const [missingPriceOnly, setMissingPriceOnly] = useState(false);
  const [staleOnly, setStaleOnly] = useState(false);
  const [sortKey, setSortKey] = useState<OverviewSortKey>('nameAsc');
  // Pending category/brand/stock edits keyed by product id, mirroring
  // update-prices: a row edit is staged here and only written on Save, so a row
  // full of half-finished picks can't leave the list mid-request.
  const [updatedProducts, setUpdatedProducts] = useState<
    Record<string, ProductEdit>
  >({});
  const [savingEdits, setSavingEdits] = useState(false);
  const [productToDelete, setProductToDelete] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Ticked rows, to move into one category together.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionLimitHit, setSelectionLimitHit] = useState(false);
  // Counted up when the waiting suggestions may have changed.
  const [waitingKey, setWaitingKey] = useState(0);
  // A Helper's waiting brands; an Admin is not shown them here.
  const brandSuggestions = useWaitingSuggestions({
    itemType: 'brand',
    ids: isHelper ? 'all' : undefined,
  });
  const {
    options: brandOptions,
    addSent: addSentBrand,
    forget: forgetBrand,
  } = useBrandOptions(brands, brandSuggestions.cards);
  const brandCellOptions = useMemo(
    () => brandOptions.map(({ id, label }) => ({ id, name: label })),
    [brandOptions],
  );
  const [addEditProductDialog, setAddEditProductDialog] =
    useState<AddEditProductProps>({ open: false, imageUrls: [] });
  const [snackbarOpen, setSnackbarOpen] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState<SnackbarProps>();

  const notify = (message: string, severity: SnackbarProps['severity']) => {
    // A refused save from the product dialog: the admin layout already says why.
    if (isHelperRefusal({ message })) return;
    setSnackbarOpen(true);
    setSnackbarMessage({ message, severity });
  };

  const flattenedCats = useMemo(
    () => flattenCategories(categories, router.locale ?? 'tk'),
    [categories, router.locale],
  );
  // What a row can be moved to: for a Helper also their waiting new categories.
  const waitingCategories = useWaitingNewThings('category');
  const categoryCellOptions = useMemo(
    () =>
      mergeWaitingNewThings(
        flattenedCats.map((option) => ({ ...option, level: option.depth })),
        waitingCategories,
        ({ id, label }, level) => ({ id, name: label, depth: level, level }),
      ),
    [flattenedCats, waitingCategories],
  );

  const loadProducts = async () => {
    if (!accessToken) return;
    const res = await fetchWithCreds<AdminProductListItem[]>({
      accessToken,
      path: '/api/product/admin-list',
      method: 'GET',
    });
    if (res.success && res.data != null) {
      setProducts(res.data);
    } else {
      notify('fetchProductsError', 'error');
    }
  };

  useEffect(() => {
    loadProducts();
  }, [accessToken]);

  useEffect(() => {
    (async () => setBrands(await fetchBrands()))();
  }, []);

  // Filtering and sorting read the saved values, so a row with an unsaved edit
  // stays where it is, in sight, until Save lands.
  const visibleProducts = useMemo(() => {
    return sortOverviewProducts(
      filterOverviewProducts(products, {
        searchKeyword,
        categoryId: categoryFilter,
        outOfStockOnly,
        recommendedOnly,
        brandId: brandFilter,
        missingPriceOnly,
        staleOnly,
        locale: router.locale ?? 'tk',
      }),
      router.locale ?? 'tk',
      sortKey,
    );
  }, [
    products,
    searchKeyword,
    categoryFilter,
    outOfStockOnly,
    recommendedOnly,
    brandFilter,
    missingPriceOnly,
    staleOnly,
    sortKey,
    router.locale,
  ]);

  const totalRows = visibleProducts.length;
  const {
    pageSize,
    currentPage,
    totalPages,
    hasPendingNavigation,
    resetPage,
    goToPage,
    changePageSize,
    cancelNavigation,
    confirmDiscard,
    confirmSave,
  } = useTablePagination(totalRows, 'editProductsPageSize');

  // Search, sort and every filter start over at the first page. Keyed on the
  // controls, not on the rows, so reloading products keeps the page.
  useEffect(() => {
    resetPage();
  }, [
    resetPage,
    searchKeyword,
    categoryFilter,
    brandFilter,
    outOfStockOnly,
    recommendedOnly,
    missingPriceOnly,
    staleOnly,
    sortKey,
  ]);

  // Pending edits are shown on top of the saved rows.
  const pageProducts = visibleProducts
    .slice((currentPage - 1) * pageSize, currentPage * pageSize)
    .map((product) => ({ ...product, ...updatedProducts[product.id] }));
  const hasPendingEdits = Object.keys(updatedProducts).length > 0;

  // Only rows on screen stay ticked: nothing is moved that can't be seen.
  useEffect(() => {
    setSelectedIds((prev) => {
      const kept = prev.filter((id) =>
        pageProducts.some((product) => product.id === id),
      );
      return kept.length === prev.length ? prev : kept;
    });
  }, [pageProducts]);

  const selectableCount = Math.min(pageProducts.length, MAX_SELECTED);
  const allSelected =
    selectableCount > 0 && selectedIds.length >= selectableCount;

  const clearSelection = () => {
    setSelectedIds([]);
    setSelectionLimitHit(false);
  };

  const toggleSelected = (productId: string) => {
    const ticked = selectedIds.includes(productId);
    const full = !ticked && selectedIds.length >= MAX_SELECTED;
    setSelectionLimitHit(full);
    if (full) return;
    setSelectedIds(
      ticked
        ? selectedIds.filter((id) => id !== productId)
        : [...selectedIds, productId],
    );
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      clearSelection();
      return;
    }
    setSelectionLimitHit(pageProducts.length > MAX_SELECTED);
    setSelectedIds(
      pageProducts.slice(0, MAX_SELECTED).map((product) => product.id),
    );
  };

  // A staged category pick of a moved row would undo the move on Save.
  const handleMoved = (productIds: string[]) => {
    setUpdatedProducts((prev) =>
      Object.fromEntries(
        Object.entries(prev).flatMap(([productId, edit]) => {
          if (!productIds.includes(productId)) return [[productId, edit]];
          const rest = { ...edit };
          delete rest.categoryId;
          return Object.keys(rest).length > 0 ? [[productId, rest]] : [];
        }),
      ),
    );
    setWaitingKey((key) => key + 1);
    loadProducts();
  };

  // The row cells are memoized, so these have to keep a stable identity across
  // renders or every keystroke in the search box would re-render all of them.
  const handleCategoryChange = useCallback(
    (productId: string, categoryId: string | null) => {
      if (categoryId == null) return; // a product always needs a category
      setUpdatedProducts((prev) => ({
        ...prev,
        [productId]: { ...prev[productId], categoryId },
      }));
    },
    [],
  );

  const handleBrandChange = useCallback(
    (productId: string, brandId: string | null) => {
      if (brandId == null) return; // a product always needs a brand
      setUpdatedProducts((prev) => ({
        ...prev,
        [productId]: { ...prev[productId], brandId },
      }));
    },
    [],
  );

  // Brands are created immediately rather than staged with the row: the row
  // edit stores a brand id, so the brand has to exist before there is anything
  // to stage. Returning the id hands the cell what it needs to select it.
  const handleCreateBrand = useCallback(
    async (name: string): Promise<string | null | false> => {
      const selection = resolveBrandSelection(brandOptions, name);
      if (selection.kind === 'noop') return null;
      // Typing the name of a brand that already exists picks it instead of
      // failing on the unique index.
      if (selection.kind === 'existing') return selection.id;
      if (!accessToken) return null;

      const res = await addEditBrand({
        type: 'add',
        name: selection.name,
        accessToken,
        fetchWithCreds,
      });
      if (isSentForApproval(res)) {
        const placeholderId: string | undefined = res.data?.placeholderIds?.[0];
        if (placeholderId == null) return null;
        addSentBrand(placeholderId, selection.name);
        return placeholderId;
      }
      // Refused: the admin layout says why, and the typed name stays put.
      if (isHelperRefusal(res)) return false;
      const created = res.data as BrandProps | undefined;
      if (!res.success || created == null) {
        notify(serverMessageKey(res.message) ?? 'createBrandError', 'error');
        return null;
      }
      // Added locally rather than refetched: the brand column resolves ids to
      // names off this list, so the new row would render blank until a reload.
      setBrands((prev) => [...prev, { id: created.id, name: created.name }]);
      return created.id;
    },
    [brandOptions, accessToken, fetchWithCreds, addSentBrand],
  );

  // A withdrawn new brand can't stay picked in a row.
  const handleBrandWithdrawn = (brandId: string) => {
    forgetBrand(brandId);
    setUpdatedProducts((prev) =>
      Object.fromEntries(
        Object.entries(prev).flatMap(([productId, edit]) => {
          if (edit.brandId !== brandId) return [[productId, edit]];
          const rest = { ...edit };
          delete rest.brandId;
          return Object.keys(rest).length > 0 ? [[productId, rest]] : [];
        }),
      ),
    );
  };

  const handleOutOfStockChange = useCallback(
    (productId: string, isOutOfStock: boolean) => {
      setUpdatedProducts((prev) => ({
        ...prev,
        [productId]: { ...prev[productId], isOutOfStock },
      }));
    },
    [],
  );

  const handleRecommendedChange = useCallback(
    (productId: string, isRecommended: boolean) => {
      setUpdatedProducts((prev) => ({
        ...prev,
        [productId]: { ...prev[productId], isRecommended },
      }));
    },
    [],
  );

  // Each row is its own multipart PUT (the product API isn't a batch JSON
  // endpoint like /api/prices), fired in parallel and only for the fields the
  // admin actually touched — an omitted field is left untouched server-side,
  // which is what keeps this from clobbering images, tags, or the base price.
  // Resolves true only when every edit was saved.
  const saveProductEdits = async (): Promise<boolean> => {
    const edits = Object.entries(updatedProducts);
    if (edits.length === 0) return true;
    setSavingEdits(true);
    try {
      const results = await Promise.all(
        edits.map(async ([productId, edit]) => {
          // A request that dies fails its own row only: the others may well
          // have been saved, and have to be marked that way.
          try {
            const formData = new FormData();
            buildProductEditFields(edit).forEach(([key, fieldValue]) =>
              formData.append(key, fieldValue),
            );
            const response = await fetch(
              `${BASE_URL}/api/product?productId=${productId}`,
              {
                method: 'PUT',
                body: formData,
                credentials: 'include',
                headers: accessToken
                  ? { Authorization: `Bearer ${accessToken}` }
                  : undefined,
              },
            );
            const json: ResponseApi<Product> = reportHelperRefusal(
              await response.json(),
            );
            return { productId, ...json };
          } catch (error) {
            console.error(error);
            return {
              productId,
              success: false,
              message: 'updateProductsError',
              data: undefined,
            };
          }
        }),
      );

      const succeeded = results.filter((result) => result.success);
      // A Helper's rows now wait for approval: nothing left to save in them.
      const done = [...succeeded, ...results.filter(isSentForApproval)];
      // An Admin's own change can make a suggestion outdated.
      if (succeeded.length > 0) setWaitingKey((key) => key + 1);
      setProducts((prev) =>
        prev.map((product) => {
          const result = succeeded.find((r) => r.productId === product.id);
          return result?.data
            ? {
                ...product,
                categoryId: result.data.categoryId,
                brandId: result.data.brandId,
                isOutOfStock: result.data.outOfStockAt != null,
                isRecommended: result.data.recommendedOrder != null,
                // The row really was just edited, so the "recently edited" sort
                // has to see it move rather than keep the pre-save timestamp.
                updatedAt: new Date(result.data.updatedAt).toISOString(),
              }
            : product;
        }),
      );
      setUpdatedProducts((prev) => {
        const remaining = { ...prev };
        done.forEach(({ productId }) => delete remaining[productId]);
        return remaining;
      });

      // Rows that failed keep their staged edit, so a full recommended list
      // gets its own message: the fix is on the recommended screen.
      if (results.some((r) => r.message === RECOMMENDED_FULL_MESSAGE)) {
        notify(RECOMMENDED_FULL_MESSAGE, 'error');
      } else if (results.some((r) => !r.success && !isHelperRefusal(r))) {
        const failed = results.find((r) => !r.success && !isHelperRefusal(r));
        notify(
          serverMessageKey(failed?.message) ?? 'updateProductsError',
          'error',
        );
      } else if (succeeded.length === results.length) {
        notify('productsUpdated', 'success');
      }
      return succeeded.length === results.length;
    } finally {
      setSavingEdits(false);
    }
  };

  const confirmDelete = async () => {
    if (productToDelete == null) return;
    const { id } = productToDelete;
    setDeleting(true);
    try {
      const outcome = deleteOutcome(
        await deleteProduct(id, accessToken),
        'deleteProductSuccess',
        'deleteProductError',
      );
      if (outcome.message) notify(outcome.message, outcome.severity);
      if (outcome.gone) {
        setProducts((prev) => prev.filter((product) => product.id !== id));
        setUpdatedProducts((prev) => {
          const remaining = { ...prev };
          delete remaining[id];
          return remaining;
        });
        // Its waiting suggestions may be outdated now.
        setWaitingKey((key) => key + 1);
      } else if (outcome.message === 'productNotFound') {
        // Deleted by someone else meanwhile.
        loadProducts();
      }
    } catch (error) {
      console.error(error);
      notify('deleteProductError', 'error');
    } finally {
      setDeleting(false);
      setProductToDelete(null);
    }
  };

  // The list payload is deliberately thin, so opening the edit form needs the
  // full record — raw multi-locale names included, which is why it skips the
  // `locale` parameter.
  const openEditDialog = async (productId: string) => {
    try {
      const rawProduct = (await fetchProducts({ productId }))?.[0];
      if (rawProduct == null) {
        notify('fetchProductsError', 'error');
        return;
      }
      setAddEditProductDialog({
        open: true,
        id: rawProduct.id,
        dialogType: 'edit',
        name: rawProduct.name,
        description: rawProduct.description,
        imageUrls: rawProduct.imgUrls,
        // Stored as "[priceId]{value}" — the form edits the reference only.
        price:
          rawProduct.price?.match(squareBracketRegex)?.[0] ?? rawProduct.price,
        tags: rawProduct.tags,
        videoUrls: rawProduct.videoUrls,
        brandId: rawProduct.brandId,
        categoryId: rawProduct.categoryId,
        isOutOfStock: rawProduct.outOfStockAt != null,
        isRecommended: rawProduct.recommendedOrder != null,
      });
    } catch (error) {
      console.error(error);
      notify('serverError', 'error');
    }
  };

  return (
    <AdminLayout titleKey="products">
      <Box
        sx={{
          p: 2,
        }}
      >
        {canViewAdminPanel(user?.grade) && (
          <Box className="flex flex-col gap-2">
            <Box className="flex flex-row items-center justify-between gap-2">
              <Typography
                variant="h6"
                sx={{ display: isMdUp ? undefined : 'none' }}
              >
                {t('products')}
              </Typography>
              <Button
                variant="contained"
                startIcon={<AddIcon />}
                onClick={() =>
                  setAddEditProductDialog({
                    open: true,
                    dialogType: 'add',
                    imageUrls: [],
                    // Pre-fills the form with whatever category is being
                    // browsed; still changeable inside the dialog.
                    categoryId: categoryFilter || undefined,
                  })
                }
              >
                {t('addNewProduct')}
              </Button>
            </Box>

            <WaitingSuggestionsNote
              itemType="product"
              ids="all"
              refreshKey={waitingKey}
            />
            {/* A Helper can add a brand from a row. An Admin is not told here:
                two counts side by side would not say which is which. */}
            {isHelper && (
              <WaitingSuggestionsView
                data={brandSuggestions}
                onWithdrawn={(card) => {
                  if (card.action === 'brand.create') {
                    handleBrandWithdrawn(card.itemId);
                  }
                }}
              />
            )}

            <Box className="flex flex-row flex-wrap gap-2">
              <TextField
                size="small"
                placeholder={t('search')}
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                sx={{ minWidth: 240 }}
              />
              <FormControl size="small" sx={{ minWidth: 200 }}>
                <InputLabel>{t('category')}</InputLabel>
                <Select
                  label={t('category')}
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                >
                  <MenuItem value="">{t('allCategories')}</MenuItem>
                  {categoryMenuItems(flattenedCats)}
                </Select>
              </FormControl>
              <FormControl size="small" sx={{ minWidth: 160 }}>
                <InputLabel>{t('brand')}</InputLabel>
                <Select
                  label={t('brand')}
                  value={brandFilter}
                  onChange={(e) => setBrandFilter(e.target.value)}
                >
                  <MenuItem value="">{t('allBrands')}</MenuItem>
                  <MenuItem value={NO_BRAND_FILTER}>{t('noBrand')}</MenuItem>
                  {brands.map((brand) => (
                    <MenuItem value={brand.id} key={brand.id}>
                      {brand.name}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <FormControl size="small" sx={{ minWidth: 170 }}>
                <InputLabel>{t('sortBy')}</InputLabel>
                <Select
                  label={t('sortBy')}
                  value={sortKey}
                  onChange={(e) =>
                    setSortKey(e.target.value as OverviewSortKey)
                  }
                >
                  <MenuItem value="nameAsc">{t('nameAToZ')}</MenuItem>
                  <MenuItem value="nameDesc">{t('nameZToA')}</MenuItem>
                  <MenuItem value="editedRecent">
                    {t('recentlyEdited')}
                  </MenuItem>
                  <MenuItem value="editedStale">
                    {t('longestNotEdited')}
                  </MenuItem>
                  <MenuItem value="priceAsc">{t('manatLowToHigh')}</MenuItem>
                  <MenuItem value="priceDesc">{t('manatHighToLow')}</MenuItem>
                </Select>
              </FormControl>
              <ToggleButton
                size="small"
                color="error"
                value="outOfStockOnly"
                selected={outOfStockOnly}
                onChange={() => setOutOfStockOnly((prev) => !prev)}
              >
                {t('outOfStockOnly')}
              </ToggleButton>
              <ToggleButton
                size="small"
                color="primary"
                value="recommendedOnly"
                selected={recommendedOnly}
                onChange={() => setRecommendedOnly((prev) => !prev)}
              >
                {t('recommendedOnly')}
              </ToggleButton>
              <ToggleButton
                size="small"
                color="warning"
                value="missingPriceOnly"
                selected={missingPriceOnly}
                onChange={() => setMissingPriceOnly((prev) => !prev)}
              >
                {t('missingPriceOnly')}
              </ToggleButton>
              <ToggleButton
                size="small"
                color="warning"
                value="staleOnly"
                selected={staleOnly}
                onChange={() => setStaleOnly((prev) => !prev)}
              >
                {t('staleOnly')}
              </ToggleButton>
              {hasPendingEdits && (
                <Button
                  variant="contained"
                  disabled={savingEdits}
                  onClick={saveProductEdits}
                >
                  {t('save')}
                </Button>
              )}
            </Box>

            {visibleProducts.length > 0 && (
              <FormControlLabel
                sx={{ alignSelf: 'flex-start', ml: 0, minHeight: 44 }}
                label={t('selectAllProducts')}
                control={
                  <Checkbox
                    checked={allSelected}
                    indeterminate={!allSelected && selectedIds.length > 0}
                    onChange={toggleSelectAll}
                    sx={{ width: 44, height: 44 }}
                  />
                }
              />
            )}

            <Table
              size="small"
              sx={{
                // Phones: each product is a block of labelled lines, so
                // nothing has to be scrolled sideways.
                [theme.breakpoints.down('sm')]: {
                  display: 'block',
                  '& thead': { display: 'none' },
                  '& tbody, & tr': { display: 'block' },
                  '& tr': {
                    py: 1,
                    borderBottom: 1,
                    borderColor: 'divider',
                  },
                  '& td': {
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1,
                    minWidth: 0,
                    border: 0,
                    px: 0,
                    py: 0.25,
                    overflowWrap: 'anywhere',
                  },
                  '& td[data-label]::before': {
                    content: 'attr(data-label)',
                    color: 'text.secondary',
                    flexShrink: 0,
                  },
                },
              }}
            >
              <TableHead>
                <TableRow>
                  <TableCell>{t('productName')}</TableCell>
                  <TableCell>{t('category')}</TableCell>
                  <TableCell>{t('brand')}</TableCell>
                  <TableCell>{t('price')}</TableCell>
                  <TableCell>{t('outOfStock')}</TableCell>
                  <TableCell>{t('recommended')}</TableCell>
                  <TableCell>{t('lastEdited')}</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {pageProducts.map((product) => (
                  <TableRow key={product.id}>
                    <TableCell>
                      <Box className="flex flex-row items-center gap-1">
                        <Checkbox
                          size="small"
                          checked={selectedIds.includes(product.id)}
                          onChange={() => toggleSelected(product.id)}
                          inputProps={{
                            'aria-label': t('selectProductNamed', {
                              name: parseName(
                                product.name,
                                router.locale ?? 'tk',
                              ),
                            }),
                          }}
                          sx={{ width: 44, height: 44, flexShrink: 0 }}
                        />
                        <span>
                          {parseName(product.name, router.locale ?? 'tk')}
                          {product.staleTier != null && (
                            <Tooltip
                              title={
                                product.staleTier === 'red'
                                  ? t('staleRedHint')
                                  : t('staleOrangeHint')
                              }
                            >
                              <Chip
                                size="small"
                                sx={{ ml: 1 }}
                                color={
                                  product.staleTier === 'red'
                                    ? 'error'
                                    : 'warning'
                                }
                                label={t('daysShort', {
                                  days: product.staleDays,
                                })}
                                tabIndex={0}
                                aria-label={`${
                                  product.staleTier === 'red'
                                    ? t('staleRedHint')
                                    : t('staleOrangeHint')
                                }: ${t('daysShort', { days: product.staleDays })}`}
                              />
                            </Tooltip>
                          )}
                        </span>
                      </Box>
                    </TableCell>
                    <TableCell data-label={t('category')}>
                      <SelectCell
                        id={product.id}
                        value={product.categoryId}
                        options={categoryCellOptions}
                        emptyLabel={t('noCategory')}
                        allowEmpty={false}
                        dirty={
                          'categoryId' in (updatedProducts[product.id] ?? {})
                        }
                        onChange={handleCategoryChange}
                      />
                    </TableCell>
                    <TableCell data-label={t('brand')}>
                      {/* A new brand can be created by typing its name rather
                          than opening the product form just to add one. */}
                      <SelectCell
                        id={product.id}
                        value={product.brandId}
                        options={brandCellOptions}
                        emptyLabel={t('noBrand')}
                        allowEmpty={false}
                        dirty={'brandId' in (updatedProducts[product.id] ?? {})}
                        onChange={handleBrandChange}
                        onCreate={handleCreateBrand}
                        createLabel={t('addNewBrand')}
                        createPlaceholder={t('brandName')}
                      />
                    </TableCell>
                    <TableCell data-label={t('price')}>
                      {/* A dead reference is called out rather than shown as a
                          blank: it renders as a permanent spinner on the
                          storefront, so it needs fixing, not just filling in. */}
                      {product.basePriceIssue == null ? (
                        `${product.basePriceTmt} ${t('manat')}`
                      ) : (
                        <Chip
                          size="small"
                          color="warning"
                          variant="outlined"
                          label={
                            product.basePriceIssue === 'danglingRef'
                              ? t('brokenPriceLink')
                              : t('noPrice')
                          }
                        />
                      )}
                    </TableCell>
                    <TableCell data-label={t('outOfStock')}>
                      <Checkbox
                        size="small"
                        checked={product.isOutOfStock}
                        inputProps={{ 'aria-label': t('outOfStock') }}
                        onChange={(e) =>
                          handleOutOfStockChange(product.id, e.target.checked)
                        }
                        // Matches the dirty affordance the category cell uses:
                        // a pending edit is coloured until the save clears it.
                        color={
                          'isOutOfStock' in (updatedProducts[product.id] ?? {})
                            ? 'warning'
                            : 'primary'
                        }
                      />
                    </TableCell>
                    <TableCell data-label={t('recommended')}>
                      {/* Ticking adds to the end of the home row; the order
                          itself is set on the recommended screen. */}
                      <Checkbox
                        size="small"
                        checked={product.isRecommended}
                        inputProps={{ 'aria-label': t('recommended') }}
                        // The recommended list is not a Helper's to change.
                        disabled={isHelper}
                        onChange={(e) =>
                          handleRecommendedChange(product.id, e.target.checked)
                        }
                        color={
                          'isRecommended' in (updatedProducts[product.id] ?? {})
                            ? 'warning'
                            : 'primary'
                        }
                      />
                    </TableCell>
                    <TableCell data-label={t('lastEdited')}>
                      {/* ISO, not a locale format: the table spans five locales
                          and an admin scanning for stale rows needs one shape
                          they can compare at a glance. Same call the price
                          table's updated column makes. */}
                      <Typography variant="body2" color="text.secondary">
                        {product.updatedAt.slice(0, 10)}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {/* Connecting prices lives in the edit form, so this row
                          only opens that one dialog. */}
                      <IconButton
                        title={t('edit')}
                        onClick={() => openEditDialog(product.id)}
                        sx={{ width: 44, height: 44 }}
                      >
                        <EditIcon color="primary" fontSize="small" />
                      </IconButton>
                      <IconButton
                        title={t('delete')}
                        aria-label={`${t('delete')}: ${parseName(
                          product.name,
                          router.locale ?? 'tk',
                        )}`}
                        onClick={() =>
                          setProductToDelete({
                            id: product.id,
                            name: parseName(
                              product.name,
                              router.locale ?? 'tk',
                            ),
                          })
                        }
                        sx={{ width: 44, height: 44 }}
                      >
                        <DeleteOutlinedIcon color="error" fontSize="small" />
                      </IconButton>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {totalRows > 0 && (
              <TablePaginationBar
                page={currentPage}
                pageCount={totalPages}
                pageSize={pageSize}
                totalRows={totalRows}
                onPageChange={(next) => goToPage(next, hasPendingEdits)}
                onPageSizeChange={(next) =>
                  changePageSize(next, hasPendingEdits)
                }
              />
            )}

            <MoveProductsBar
              selected={pageProducts
                .filter((product) => selectedIds.includes(product.id))
                .map((product) => ({
                  id: product.id,
                  name: parseName(product.name, router.locale ?? 'tk'),
                }))}
              max={MAX_SELECTED}
              limitHit={selectionLimitHit}
              options={categoryCellOptions}
              isHelper={isHelper}
              accessToken={accessToken}
              onClear={clearSelection}
              onMoved={handleMoved}
              onError={(message) => notify(message, 'error')}
            />
          </Box>
        )}

        {hasPendingNavigation && (
          <UnsavedEditsDialog
            text={t('paginationUnsavedProductsText')}
            isSaving={savingEdits}
            onCancel={cancelNavigation}
            onDiscard={() => confirmDiscard(() => setUpdatedProducts({}))}
            onSave={() => confirmSave(saveProductEdits)}
          />
        )}

        {addEditProductDialog.open && (
          <AddEditProductDialog
            args={addEditProductDialog}
            snackbarErrorHandler={(message) => notify(message, 'error')}
            handleClose={() => {
              setAddEditProductDialog({ open: false, imageUrls: [] });
              // Names, categories and stock flags shown above may have changed,
              // and the form can add, rename and delete brands.
              loadProducts();
              fetchBrands().then(setBrands);
              brandSuggestions.reload();
              // Saved, or a suggestion withdrawn in the form.
              setWaitingKey((key) => key + 1);
            }}
          />
        )}

        <DeleteConfirmPanel
          open={productToDelete != null}
          title={t('deleteProduct')}
          question={`${productToDelete?.name ?? ''} \u2014 ${t(
            'confirmDeleteProduct',
          )}`}
          isHelper={isHelper}
          busy={deleting}
          onCancel={() => setProductToDelete(null)}
          onConfirm={confirmDelete}
        />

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
      </Box>
    </AdminLayout>
  );
}
