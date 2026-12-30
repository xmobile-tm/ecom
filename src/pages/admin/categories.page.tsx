import { canViewAdminPanel, isHelperGrade } from '@/lib/roles';
import AddEditCategoriesDialog from '@/pages/components/AddEditCategoriesDialog';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import DeleteConfirmPanel, {
  deleteOutcome,
} from '@/pages/components/admin/DeleteConfirmPanel';
import {
  mergeWaitingNewThings,
  useNewThingsOf,
} from '@/pages/components/admin/approvals/useWaitingNewThings';
import useWaitingSuggestions from '@/pages/components/admin/approvals/useWaitingSuggestions';
import { WaitingSuggestionsView } from '@/pages/components/admin/approvals/WaitingSuggestionsNote';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { fetchWithoutCreds, useFetchWithCreds } from '@/pages/lib/fetch';
import { isHelperRefusal, isSentForApproval } from '@/pages/lib/helperRefusal';
import { usePlatform } from '@/pages/lib/PlatformContext';
import {
  POPULAR_CATEGORIES_SECTION_MAX,
  POPULAR_ROOT_LIMIT_CODE,
} from '@/pages/lib/popularCategoriesLayout';
import { serverMessageKey } from '@/pages/lib/serverMessageKey';
import {
  EditCategoriesProps,
  ExtendedCategory,
  ResponseApi,
} from '@/pages/lib/types';
import { deleteCategory, parseName } from '@/pages/lib/utils';
import { useUserContext } from '@/pages/lib/UserContext';
import { categoryIdClasses } from '@/styles/classMaps/category/id';
import { colors, fontClassName } from '@/styles/theme';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
import AddIcon from '@mui/icons-material/Add';
import CreateNewFolderOutlinedIcon from '@mui/icons-material/CreateNewFolderOutlined';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import DriveFileMoveIcon from '@mui/icons-material/DriveFileMove';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Snackbar,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react';

export const getServerSideProps = adminServerSideProps();

const ROOT_VALUE = '__root__';

function collectSubtreeIds(category: ExtendedCategory): Set<string> {
  const ids = new Set<string>([category.id]);
  (category.successorCategories ?? []).forEach((sub) => {
    collectSubtreeIds(sub).forEach((id) => {
      ids.add(id);
    });
  });
  return ids;
}

function flattenForParentSelect(
  cats: ExtendedCategory[],
  locale: string,
  excludeIds: Set<string>,
  depth = 0,
  out: { id: string; label: string; level: number }[] = [],
): { id: string; label: string; level: number }[] {
  cats.forEach((c) => {
    if (excludeIds.has(c.id)) {
      return;
    }
    const prefix = depth > 0 ? `${'\u2014 '.repeat(depth)}` : '';
    out.push({
      id: c.id,
      label: `${prefix}${parseName(c.name, locale)}`,
      level: depth,
    });
    flattenForParentSelect(
      c.successorCategories ?? [],
      locale,
      excludeIds,
      depth + 1,
      out,
    );
  });
  return out;
}

interface CategoryTreeRowProps {
  category: ExtendedCategory;
  locale: string;
  depth: number;
  siblingIndex: number;
  siblingCount: number;
  busy: boolean;
  onMove: (categoryId: string, direction: 'up' | 'down') => void;
  onOpenParentDialog: (category: ExtendedCategory) => void;
  onEdit: (category: ExtendedCategory) => void;
  onAddChild: (category: ExtendedCategory) => void;
  onTogglePopular: (categoryId: string, popular: boolean) => void;
  onDelete: (category: ExtendedCategory) => void;
  canSetPopular: boolean;
}

function CategoryTreeRow({
  category,
  locale,
  depth,
  siblingIndex,
  siblingCount,
  busy,
  onMove,
  onOpenParentDialog,
  onEdit,
  onAddChild,
  onTogglePopular,
  onDelete,
  canSetPopular,
}: CategoryTreeRowProps) {
  const t = useTranslations();
  const title = parseName(category.name, locale);
  const subs = category.successorCategories ?? [];
  const canUp = siblingIndex > 0;
  const canDown = siblingIndex < siblingCount - 1;
  const isPopular = category.popular === true;

  return (
    <Box>
      <Box
        sx={{
          display: 'flex',
          // On a phone the buttons move under the name.
          flexWrap: 'wrap',
          alignItems: 'center',
          columnGap: 0.5,
          pl: 1.5 + depth * 2,
          py: 0.75,
          pr: 0.5,
          borderBottom: '1px solid',
          borderColor: 'divider',
        }}
      >
        <Typography
          className={fontClassName.className}
          sx={{
            flex: '1 1 140px',
            minWidth: 0,
            overflowWrap: 'anywhere',
            fontWeight: depth === 0 ? 600 : 400,
          }}
          fontSize={15}
        >
          {title}
        </Typography>
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
            ml: 'auto',
            '& .MuiIconButton-root': { width: 44, height: 44 },
          }}
        >
          {depth === 0 && (
            <Tooltip
              title={
                canSetPopular
                  ? t('categoryPopular')
                  : t('categoryPopularLimitTooltip')
              }
            >
              <span>
                <IconButton
                  size="small"
                  disabled={busy || !canSetPopular}
                  onClick={() => onTogglePopular(category.id, !isPopular)}
                  aria-label={t('categoryPopular')}
                  aria-pressed={isPopular}
                  sx={{
                    color: isPopular ? colors.main : 'text.secondary',
                  }}
                >
                  {isPopular ? (
                    <StarIcon fontSize="small" />
                  ) : (
                    <StarBorderIcon fontSize="small" />
                  )}
                </IconButton>
              </span>
            </Tooltip>
          )}
          <Tooltip title={t('moveCategoryUp')}>
            <span>
              <IconButton
                size="small"
                disabled={busy || !canUp}
                onClick={() => onMove(category.id, 'up')}
                aria-label={t('moveCategoryUp')}
              >
                <KeyboardArrowUpIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title={t('moveCategoryDown')}>
            <span>
              <IconButton
                size="small"
                disabled={busy || !canDown}
                onClick={() => onMove(category.id, 'down')}
                aria-label={t('moveCategoryDown')}
              >
                <KeyboardArrowDownIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title={t('changeCategoryParent')}>
            <span>
              <IconButton
                size="small"
                disabled={busy}
                onClick={() => onOpenParentDialog(category)}
                aria-label={t('changeCategoryParent')}
              >
                <DriveFileMoveIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title={t('addSubcategory')}>
            <span>
              <IconButton
                size="small"
                disabled={busy}
                onClick={() => onAddChild(category)}
                aria-label={t('addSubcategory')}
              >
                <CreateNewFolderOutlinedIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title={t('editCategory')}>
            <span>
              <IconButton
                size="small"
                disabled={busy}
                onClick={() => onEdit(category)}
                aria-label={t('editCategory')}
              >
                <EditOutlinedIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title={t('delete')}>
            <span>
              <IconButton
                size="small"
                color="error"
                disabled={busy}
                onClick={() => onDelete(category)}
                aria-label={`${t('delete')}: ${title}`}
              >
                <DeleteOutlinedIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        </Box>
      </Box>
      {subs.map((child, i, arr) => (
        <CategoryTreeRow
          key={child.id}
          category={child}
          locale={locale}
          depth={depth + 1}
          siblingIndex={i}
          siblingCount={arr.length}
          busy={busy}
          onMove={onMove}
          onOpenParentDialog={onOpenParentDialog}
          onEdit={onEdit}
          onAddChild={onAddChild}
          onTogglePopular={onTogglePopular}
          onDelete={onDelete}
          canSetPopular={depth === 0 ? canSetPopular : true}
        />
      ))}
    </Box>
  );
}

export default function CategoryHierarchyPage() {
  const router = useRouter();
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const platform = usePlatform();
  const t = useTranslations();
  const locale = router.locale ?? 'ru';
  const { user, accessToken, isLoading } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();

  const [categories, setCategories] = useState<ExtendedCategory[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingTree, setLoadingTree] = useState(true);
  const [busy, setBusy] = useState(false);
  // Counted up when the waiting suggestions may have changed.
  const [waitingKey, setWaitingKey] = useState(0);

  const waiting = useWaitingSuggestions({
    itemType: 'category',
    ids: 'all',
    refreshKey: waitingKey,
  });
  const newCategories = useNewThingsOf(waiting.cards, 'category');

  const [categoryToDelete, setCategoryToDelete] =
    useState<ExtendedCategory | null>(null);

  const [parentDialogCat, setParentDialogCat] =
    useState<ExtendedCategory | null>(null);
  const [parentSelectValue, setParentSelectValue] =
    useState<string>(ROOT_VALUE);

  const [categoryDialog, setCategoryDialog] = useState<EditCategoriesProps>({
    open: false,
  });

  const [snackbarOpen, setSnackbarOpen] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState('');
  const [snackbarSeverity, setSnackbarSeverity] = useState<
    'success' | 'error' | 'warning'
  >('success');

  const showSnackbar = useCallback(
    (message: string, severity: 'success' | 'error' | 'warning') => {
      setSnackbarMessage(message);
      setSnackbarSeverity(severity);
      setSnackbarOpen(true);
    },
    [],
  );

  const loadCategories = useCallback(async (): Promise<
    ExtendedCategory[] | null
  > => {
    setLoadingTree(true);
    setLoadError(null);
    try {
      const res: ResponseApi<ExtendedCategory[]> = await fetchWithoutCreds(
        '/api/category',
        'GET',
      );
      if (res.success && res.data) {
        setCategories(res.data);
        return res.data;
      }
      setLoadError(
        t(serverMessageKey(res.message) ?? 'categoryHierarchyLoadError'),
      );
      return null;
    } catch {
      setLoadError(t('categoryHierarchyLoadError'));
      return null;
    } finally {
      setLoadingTree(false);
    }
  }, [t]);

  useEffect(() => {
    if (isLoading) return;
    if (!user) {
      router.push('/user/signin');
      return;
    }
    if (!canViewAdminPanel(user.grade)) {
      router.push('/');
    }
  }, [user, isLoading, router]);

  useEffect(() => {
    if (!user || !canViewAdminPanel(user.grade)) return;
    loadCategories();
  }, [user, loadCategories]);

  const parentOptions = useMemo(() => {
    if (!parentDialogCat) return [];
    const exclude = collectSubtreeIds(parentDialogCat);
    // A waiting category under an excluded one is left out with it.
    return mergeWaitingNewThings(
      flattenForParentSelect(categories, locale, exclude),
      newCategories,
      (thing, level) => ({
        id: thing.id,
        label: `${'\u2014 '.repeat(level)}${thing.label}`,
        level,
      }),
    );
  }, [parentDialogCat, categories, locale, newCategories]);

  const popularRootCount = useMemo(
    () =>
      categories.filter((c) => c.predecessorId == null && c.popular === true)
        .length,
    [categories],
  );

  const openParentDialog = useCallback((cat: ExtendedCategory) => {
    setParentDialogCat(cat);
    if (cat.predecessorId == null) {
      setParentSelectValue(ROOT_VALUE);
    } else {
      setParentSelectValue(cat.predecessorId);
    }
  }, []);

  const closeParentDialog = useCallback(() => {
    setParentDialogCat(null);
  }, []);

  const openAddDialog = useCallback(() => {
    setCategoryDialog({ open: true, dialogType: 'add' });
  }, []);

  const openAddChildDialog = useCallback((parent: ExtendedCategory) => {
    setCategoryDialog({ open: true, dialogType: 'add', parentId: parent.id });
  }, []);

  const openEditDialog = useCallback((cat: ExtendedCategory) => {
    setCategoryDialog({
      open: true,
      dialogType: 'edit',
      categoryId: cat.id,
      categoryName: cat.name,
      imageUrl: cat.imgUrl ?? undefined,
      popular: cat.popular ?? false,
    });
  }, []);

  const handleCategoryDialogResult = useCallback(
    (
      message: string,
      severity: 'success' | 'error' | 'warning' = 'success',
    ) => {
      showSnackbar(message, severity);
      if (severity === 'success') {
        loadCategories().catch(() => {});
      }
    },
    [showSnackbar, loadCategories],
  );

  const runHierarchyMutation = useCallback(
    async (body: object) => {
      if (!accessToken) {
        showSnackbar(t('authError'), 'error');
        return false;
      }
      setBusy(true);
      try {
        const res = await fetchWithCreds({
          accessToken,
          path: '/api/category/hierarchy',
          method: 'POST',
          body,
        });
        if (res.success) {
          // An Admin's own change can make a suggestion outdated.
          setWaitingKey((key) => key + 1);
          const next = await loadCategories();
          const action =
            body && typeof body === 'object' && 'action' in body
              ? (body as { action?: string }).action
              : undefined;
          const popularFlag =
            body && typeof body === 'object' && 'popular' in body
              ? (body as { popular?: boolean }).popular
              : undefined;
          if (next && action === 'setPopular' && popularFlag === true) {
            const n = next.filter(
              (c) => c.predecessorId == null && c.popular === true,
            ).length;
            if (n >= POPULAR_CATEGORIES_SECTION_MAX) {
              showSnackbar(
                t('categoryHierarchyUpdateSuccessPopularFull'),
                'success',
              );
              return true;
            }
          }
          showSnackbar(t('categoryHierarchyUpdateSuccess'), 'success');
          return true;
        }
        // The admin layout already says so; true closes the move dialog.
        if (isSentForApproval(res)) return true;
        // The admin layout already says why.
        if (isHelperRefusal(res)) return false;
        if (res.message === POPULAR_ROOT_LIMIT_CODE) {
          showSnackbar(t('categoryHierarchyPopularLimitReached'), 'warning');
          return false;
        }
        showSnackbar(
          t(serverMessageKey(res.message) ?? 'categoryHierarchyUpdateError'),
          'error',
        );
        return false;
      } catch {
        showSnackbar(t('categoryHierarchyUpdateError'), 'error');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [accessToken, fetchWithCreds, loadCategories, showSnackbar, t],
  );

  const handleMove = useCallback(
    (categoryId: string, direction: 'up' | 'down') => {
      runHierarchyMutation({
        action: 'reorderSibling',
        categoryId,
        direction,
      }).catch(() => {});
    },
    [runHierarchyMutation],
  );

  const handleTogglePopular = useCallback(
    (categoryId: string, popular: boolean) => {
      runHierarchyMutation({
        action: 'setPopular',
        categoryId,
        popular,
      }).catch(() => {});
    },
    [runHierarchyMutation],
  );

  const handleApplyParent = useCallback(async () => {
    if (!parentDialogCat) return;
    const newPredecessorId =
      parentSelectValue === ROOT_VALUE ? null : parentSelectValue;
    const ok = await runHierarchyMutation({
      action: 'setParent',
      categoryId: parentDialogCat.id,
      newPredecessorId,
    });
    if (ok) closeParentDialog();
  }, [
    parentDialogCat,
    parentSelectValue,
    runHierarchyMutation,
    closeParentDialog,
  ]);

  const confirmDelete = async () => {
    if (categoryToDelete == null) return;
    setBusy(true);
    try {
      const outcome = deleteOutcome(
        await deleteCategory(categoryToDelete.id, accessToken),
        'categoryDeleted',
        'deleteCategoryError',
      );
      if (outcome.message) {
        showSnackbar(t(outcome.message), outcome.severity);
      }
      if (outcome.gone || outcome.message === 'categoryNotFound') {
        setWaitingKey((key) => key + 1);
        await loadCategories();
      }
    } catch (error) {
      console.error(error);
      showSnackbar(t('deleteCategoryError'), 'error');
    } finally {
      setBusy(false);
      setCategoryToDelete(null);
    }
  };

  if (isLoading) {
    return (
      <AdminLayout titleKey="categories">
        <Box className={categoryIdClasses.boxes.main[platform]}>
          <Box
            sx={{
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              minHeight: 200,
            }}
          >
            <CircularProgress />
          </Box>
        </Box>
      </AdminLayout>
    );
  }

  if (!user || !canViewAdminPanel(user.grade)) {
    return null;
  }

  let treePanel: ReactNode;
  if (loadingTree) {
    treePanel = (
      <Box className="flex justify-center py-8">
        <CircularProgress />
      </Box>
    );
  } else if (loadError) {
    treePanel = (
      <Typography color="error" className={fontClassName.className}>
        {loadError}
      </Typography>
    );
  } else {
    treePanel = (
      <Box
        sx={{
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 1,
          overflow: 'hidden',
          bgcolor: 'background.paper',
        }}
      >
        {categories.length === 0 ? (
          <Typography
            className={fontClassName.className}
            sx={{ p: 2 }}
            color="text.secondary"
          >
            {t('categoryHierarchyEmpty')}
          </Typography>
        ) : (
          categories.map((cat, i, arr) => (
            <CategoryTreeRow
              key={cat.id}
              category={cat}
              locale={locale}
              depth={0}
              siblingIndex={i}
              siblingCount={arr.length}
              busy={busy}
              onMove={handleMove}
              onOpenParentDialog={openParentDialog}
              onEdit={openEditDialog}
              onAddChild={openAddChildDialog}
              onTogglePopular={handleTogglePopular}
              onDelete={setCategoryToDelete}
              canSetPopular={
                popularRootCount < POPULAR_CATEGORIES_SECTION_MAX ||
                cat.popular === true
              }
            />
          ))
        )}
      </Box>
    );
  }

  return (
    <AdminLayout titleKey="categories">
      <Box
        className={`${categoryIdClasses.boxes.main[platform]} flex flex-col gap-4 w-full max-w-[720px] mx-auto`}
        sx={{
          px: isMdUp ? 4 : 2,
          pb: 4,
        }}
      >
        <Box className="hidden md:flex flex-row items-center gap-2">
          <AccountTreeIcon
            sx={{ fontSize: isMdUp ? 28 : 24, color: colors.main }}
          />
          <Typography
            fontWeight={700}
            fontSize={isMdUp ? 22 : 18}
            className={fontClassName.className}
          >
            {t('categoryHierarchy')}
          </Typography>
        </Box>

        <Typography
          variant="body2"
          color="text.secondary"
          className={fontClassName.className}
          sx={{ lineHeight: 1.5 }}
        >
          {t('categoryHierarchySubtitle')}
        </Typography>

        <WaitingSuggestionsView data={waiting} />

        <Box className="flex justify-end">
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={openAddDialog}
            disabled={busy}
            className={fontClassName.className}
            sx={{
              textTransform: 'none',
              bgcolor: colors.main,
              '&:hover': { bgcolor: colors.buttonHoverBg },
            }}
          >
            {t('addNewCategory')}
          </Button>
        </Box>

        <Divider />

        {treePanel}
      </Box>

      <Dialog
        open={parentDialogCat != null}
        onClose={closeParentDialog}
        fullWidth
        maxWidth="sm"
        PaperProps={{ sx: { borderRadius: 2 } }}
      >
        <DialogTitle className={fontClassName.className}>
          {t('changeCategoryParent')}
        </DialogTitle>
        <DialogContent>
          <Typography
            variant="body2"
            color="text.secondary"
            className={fontClassName.className}
            sx={{ mb: 2 }}
          >
            {parentDialogCat ? parseName(parentDialogCat.name, locale) : ''}
          </Typography>
          <FormControl fullWidth size="small" sx={{ mt: 1 }}>
            <InputLabel id="category-parent-select-label">
              {t('categoryParent')}
            </InputLabel>
            <Select
              labelId="category-parent-select-label"
              label={t('categoryParent')}
              value={parentSelectValue}
              onChange={(e) => setParentSelectValue(e.target.value as string)}
            >
              <MenuItem value={ROOT_VALUE}>{t('categoryParentRoot')}</MenuItem>
              {parentOptions.map((opt) => (
                <MenuItem
                  key={opt.id}
                  value={opt.id}
                  sx={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}
                >
                  {opt.label}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={closeParentDialog} color="inherit">
            {t('cancel')}
          </Button>
          <Button
            variant="contained"
            onClick={() => {
              handleApplyParent().catch(() => {});
            }}
            disabled={busy}
            sx={{
              bgcolor: colors.main,
              '&:hover': { bgcolor: colors.buttonHoverBg },
            }}
          >
            {t('save')}
          </Button>
        </DialogActions>
      </Dialog>

      {categoryDialog.open && (
        <AddEditCategoriesDialog
          editCategoriesModal={categoryDialog}
          handleClose={() => {
            setCategoryDialog({ open: false });
            // Saved, or a suggestion withdrawn in the form.
            setWaitingKey((key) => key + 1);
          }}
          onSuccess={handleCategoryDialogResult}
        />
      )}

      <DeleteConfirmPanel
        open={categoryToDelete != null}
        title={t('deleteCategory')}
        question={t('confirmDeleteOneCategory', {
          name: categoryToDelete
            ? parseName(categoryToDelete.name, locale)
            : '',
        })}
        isHelper={isHelperGrade(user.grade)}
        busy={busy}
        onCancel={() => setCategoryToDelete(null)}
        onConfirm={() => {
          confirmDelete().catch(() => {});
        }}
      />

      <Snackbar
        open={snackbarOpen}
        autoHideDuration={5000}
        onClose={() => setSnackbarOpen(false)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          severity={snackbarSeverity}
          onClose={() => setSnackbarOpen(false)}
          className={fontClassName.className}
        >
          {snackbarMessage}
        </Alert>
      </Snackbar>
    </AdminLayout>
  );
}
