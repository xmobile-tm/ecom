import BASE_URL from '@/lib/ApiEndpoints';
import { isHelperGrade } from '@/lib/roles';
import AddEditCategoriesDialog from '@/pages/components/AddEditCategoriesDialog';
import AppInstallBar from '@/pages/components/AppInstallBar';
import CustomAppBar from '@/pages/components/Appbar';
import ChatWidget from '@/pages/components/chat/ChatWidget';
import DeleteDialog from '@/pages/components/DeleteDialog';
import Footer from '@/pages/components/Footer';
import FcmManager from '@/pages/components/FcmManager';
import MobileCartButton from '@/pages/components/MobileCartButton';
import HomeSnowfall from '@/pages/components/seasonal/HomeSnowfall';
import { fetchCategories, fetchProducts } from '@/pages/lib/apis';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { MAIN_BG_COLOR, mobileBottomNavHeight } from '@/pages/lib/constants';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { usePrevProductContext } from '@/pages/lib/PrevProductContext';
import { useProductContext } from '@/pages/lib/ProductContext';
import {
  DeleteCategoriesProps,
  EditCategoriesProps,
  ExtendedCategory,
  ResponseApi,
} from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { deleteCategory } from '@/pages/lib/utils';
import { layoutClasses } from '@/styles/classMaps/components/layout';
import { snackbarClasses } from '@/styles/classMaps/components/snackbar';
import { fontClassName } from '@/styles/theme';
import { appbarClasses } from '@/styles/classMaps/components/appbar';
import { Box, IconButton, Snackbar, Typography } from '@mui/material';
import { AlertTriangle, ArrowLeft, CheckCircle2, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ReactNode, useEffect, useState } from 'react';

const snackbarIcon = {
  success: CheckCircle2,
  error: XCircle,
  warning: AlertTriangle,
};

type SnackbarSeverity = 'success' | 'error' | 'warning';

interface LayoutProps {
  children: ReactNode;
  handleHeaderBackButton?: () => void;
  /**
   * Also show handleHeaderBackButton on mobile, where the Appbar renders
   * nothing off the home screen. `mobilePageTitle` places the existing page
   * title beside it when that screen has one.
   */
  mobileBackButton?: boolean;
  mobilePageTitle?: string;
  showHomeHeader?: boolean;
  onHomeFilterClick?: () => void;
}

export default function Layout({
  children,
  handleHeaderBackButton,
  mobileBackButton = false,
  mobilePageTitle,
  showHomeHeader = false,
  onHomeFilterClick,
}: LayoutProps) {
  const [editCategoriesModal, setEditCategoriesModal] =
    useState<EditCategoriesProps>({ open: false });
  const [deleteCategoriesModal, setDeleteCategoriesModal] =
    useState<DeleteCategoriesProps>({ open: false });
  const [snackbar, setSnackbar] = useState<{
    open: boolean;
    message: string;
    severity: SnackbarSeverity;
  }>({ open: false, message: '', severity: 'success' });
  const t = useTranslations();
  const { accessToken, user } = useUserContext();
  const { setCategories, setSelectedCategoryId, categories } =
    useCategoryContext();
  const { setProducts } = useProductContext();
  const { setPrevCategory, setPrevProducts } = usePrevProductContext();
  const platform = usePlatform();

  useEffect(() => {
    if (categories.length > 0) return;
    (async () => {
      const { success, data: categoriesData } = await fetchCategories();

      if (success && categoriesData) {
        setCategories(categoriesData);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Box
      className={
        platform === 'mobile' && showHomeHeader
          ? layoutClasses.main.mobileHome
          : layoutClasses.main[platform]
      }
    >
      {/* Home has its own app card mid-page (AppDownloadBanner). */}
      {platform === 'mobile' && !showHomeHeader && <AppInstallBar />}
      <CustomAppBar
        handleBackButton={handleHeaderBackButton}
        showHomeHeader={showHomeHeader}
        onHomeFilterClick={onHomeFilterClick}
        setDeleteCategoriesModal={setDeleteCategoriesModal}
        setEditCategoriesModal={setEditCategoriesModal}
      />
      <FcmManager />
      {showHomeHeader && <HomeSnowfall />}
      <Box
        component="main"
        className={`bg-[${MAIN_BG_COLOR}] min-h-screen w-full relative flex flex-col`}
      >
        {platform === 'mobile' &&
          mobileBackButton &&
          handleHeaderBackButton && (
            <Box
              className={layoutClasses.mobileBackButton}
              data-mobile-page-header
            >
              <IconButton
                aria-label={t('back')}
                className={appbarClasses.backButtonCircle.mobile}
                onClick={handleHeaderBackButton}
              >
                <ArrowLeft className={appbarClasses.backIconCircle.mobile} />
              </IconButton>
              {mobilePageTitle && (
                <Typography
                  component="h1"
                  className={`${fontClassName.className} ${layoutClasses.mobilePageTitle}`}
                >
                  {mobilePageTitle}
                </Typography>
              )}
              <MobileCartButton className="ml-auto" />
            </Box>
          )}
        <Box
          className="flex-1 flex flex-col w-full"
          // clearance for the fixed mobile bottom nav (Footer.tsx) so page
          // content is never hidden behind it, +16px breathing room
          sx={
            platform === 'mobile'
              ? { paddingBottom: `${mobileBottomNavHeight + 16}px` }
              : undefined
          }
        >
          {children}
        </Box>
        <Footer />
      </Box>
      {editCategoriesModal.open && (
        <AddEditCategoriesDialog
          editCategoriesModal={editCategoriesModal}
          handleClose={() =>
            setEditCategoriesModal({ open: false, dialogType: undefined })
          }
          onSuccess={(message, severity = 'success') =>
            setSnackbar({ open: true, message, severity })
          }
        />
      )}
      {deleteCategoriesModal.open && (
        <DeleteDialog
          description={t('confirmDeleteCategory')}
          title={t('deleteCategories')}
          blueButtonText={t('cancel')}
          redButtonText={t('delete')}
          handleClose={() =>
            setDeleteCategoriesModal({
              open: false,
              categoryId: undefined,
            })
          }
          handleDelete={async () => {
            try {
              const { categoryId } = deleteCategoriesModal;
              if (categoryId == null) return;
              const { success, message } = await deleteCategory(
                categoryId,
                accessToken,
              );

              if (!success) {
                setSnackbar({
                  open: true,
                  message: t(
                    message === 'categoryHasActiveBanner'
                      ? message
                      : 'deleteCategoryError',
                  ),
                  severity: 'error',
                });
                return;
              }

              const {
                success: catSuccess,
                data: updatedCategories,
              }: ResponseApi<ExtendedCategory[]> = await (
                await fetch(`${BASE_URL}/api/category`)
              ).json();

              if (catSuccess && updatedCategories) {
                setCategories(updatedCategories);

                if (
                  updatedCategories.length > 0 &&
                  updatedCategories[0]?.id != null
                ) {
                  setSelectedCategoryId(updatedCategories[0].id);
                  const prods = await fetchProducts({
                    categoryIds: [updatedCategories[0].id],
                    staffToken: accessToken,
                  });
                  setProducts(prods);
                  setPrevProducts(prods);
                  setPrevCategory(updatedCategories[0].id);
                } else {
                  setSelectedCategoryId(undefined);
                  setProducts([]);
                }
              }
              setSnackbar({
                open: true,
                message: t('categoryDeleted'),
                severity: 'success',
              });
            } catch (error) {
              console.error(error);
            } finally {
              setDeleteCategoriesModal({
                open: false,
                categoryId: undefined,
              });
            }
          }}
        />
      )}
      <Snackbar
        open={snackbar.open}
        autoHideDuration={3000}
        disableWindowBlurListener
        onClose={() => setSnackbar((prev) => ({ ...prev, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        sx={
          platform === 'mobile'
            ? { bottom: `${mobileBottomNavHeight + 8}px !important` }
            : undefined
        }
      >
        <Box className={snackbarClasses.pill}>
          {(() => {
            const Icon = snackbarIcon[snackbar.severity];
            return (
              <Icon
                size={20}
                className={snackbarClasses.icon[snackbar.severity]}
              />
            );
          })()}
          <Typography
            className={`${fontClassName.className} ${snackbarClasses.message}`}
          >
            {snackbar.message}
          </Typography>
        </Box>
      </Snackbar>
      {/* A Helper can't open a customer chat yet. */}
      {!isHelperGrade(user?.grade) && <ChatWidget />}
    </Box>
  );
}
