import useWaitingNewThings, {
  mergeWaitingNewThings,
} from '@/pages/components/admin/approvals/useWaitingNewThings';
import useWaitingPictures from '@/pages/components/admin/approvals/useWaitingPictures';
import useWaitingSuggestions from '@/pages/components/admin/approvals/useWaitingSuggestions';
import { WaitingSuggestionsView } from '@/pages/components/admin/approvals/WaitingSuggestionsNote';
import { isHelperRefusal, isSentForApproval } from '@/pages/lib/helperRefusal';
import {
  getCategoryMediaUrl,
  isRemoteImageUrl,
  PRODUCT_IMAGE_FALLBACK,
} from '@/pages/lib/mediaUrls';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useUserContext } from '@/pages/lib/UserContext';
import {
  findParentCategory,
  flattenCategories,
} from '@/pages/lib/categoryPathUtils';
import { HIGHEST_LEVEL_CATEGORY_ID } from '@/pages/lib/constants';
import { POPULAR_ROOT_LIMIT_CODE } from '@/pages/lib/popularCategoriesLayout';
import { serverMessageKey } from '@/pages/lib/serverMessageKey';
import { EditCategoriesProps } from '@/pages/lib/types';
import {
  VisuallyHiddenInput,
  addEditCategory,
  parseName,
} from '@/pages/lib/utils';
import { addEditCategoriesDialogClasses } from '@/styles/classMaps/components/addEditCategoriesDialog';
import { BrokenImageOutlined, DeleteOutlined } from '@mui/icons-material';
import CloudUploadIcon from '@mui/icons-material/CloudUpload';
import LoadingButton from '@mui/lab/LoadingButton';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  TextField,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type SnackbarSeverity = 'error' | 'warning' | 'success';

interface EditCategoriesDialogProps {
  handleClose: () => void;
  editCategoriesModal: EditCategoriesProps;
  onSuccess: (message: string, severity?: SnackbarSeverity) => void;
}

// Not `URL.canParse`, which older phone browsers lack.
function isUrl(value: string): boolean {
  try {
    return Boolean(new URL(value));
  } catch {
    return false;
  }
}

export default function AddEditCategoriesDialog({
  handleClose,
  editCategoriesModal: {
    categoryName,
    dialogType,
    imageUrl,
    popular: initialPopular,
    categoryId: editCategoryId,
    parentId,
  },
  onSuccess,
}: EditCategoriesDialogProps) {
  const [loading, setLoading] = useState(false);
  const {
    categories,
    setCategories,
    selectedCategoryId,
    setSelectedCategoryId,
  } = useCategoryContext();
  const { accessToken } = useUserContext();
  const t = useTranslations();
  const [categoryImageFile, setCategoryImageFile] = useState<File>();
  // The logo as a data URL while a picked file waits to be saved.
  const [pickedLogo, setPickedLogo] = useState<string>();
  // What the URL field holds, which may be half typed. A stored upload is a
  // file path, so it stays out of the field and only the trash button drops it.
  const [urlText, setUrlText] = useState(
    imageUrl != null && isRemoteImageUrl(imageUrl) ? imageUrl : '',
  );
  const [logoRemoved, setLogoRemoved] = useState(false);
  const categoryImageUrl = isUrl(urlText) ? urlText : undefined;
  const [popularChecked, setPopularChecked] = useState(initialPopular ?? false);
  const [predecessorId, setPredecessorId] = useState<string>(
    HIGHEST_LEVEL_CATEGORY_ID,
  );

  const parsedCategoryName = JSON.parse(categoryName ?? '{}');
  const router = useRouter();
  const platform = usePlatform();

  useEffect(() => {
    if (dialogType === 'edit' && editCategoryId) {
      const parent = findParentCategory(editCategoryId, categories);
      setPredecessorId(parent?.id ?? HIGHEST_LEVEL_CATEGORY_ID);
    } else {
      setPredecessorId(parentId ?? HIGHEST_LEVEL_CATEGORY_ID);
    }
  }, [dialogType, editCategoryId, parentId, categories]);

  useEffect(() => {
    setPopularChecked(initialPopular ?? false);
  }, [initialPopular]);

  const ownId = dialogType === 'edit' ? editCategoryId : undefined;
  const suggestions = useWaitingSuggestions({
    itemType: 'category',
    ids: ownId,
  });
  const waitingPictures = useWaitingPictures({
    data: suggestions,
    action: 'category.images',
    itemId: ownId,
  });
  // The Helper's waiting picture suggestion this form is built on, if any.
  const [imagesBase, setImagesBase] = useState<string>();
  // Set when a save was answered "nothing changed", which can mean that it
  // withdrew that suggestion.
  const nothingChanged = useRef(false);

  const resetImage = useCallback((url: string) => {
    setUrlText(url);
    setPickedLogo(undefined);
    setCategoryImageFile(undefined);
    setLogoRemoved(false);
  }, []);
  const liveUrl =
    imageUrl != null && isRemoteImageUrl(imageUrl) ? imageUrl : '';

  // A card that disappears by itself leaves the draft: the server then refuses
  // the old base and asks to reload.
  useEffect(() => {
    const { suggestionId } = waitingPictures;
    if (suggestionId) {
      setImagesBase(suggestionId);
      // Nothing of the live picture may be sent on top of the waiting one.
      resetImage('');
    } else if (nothingChanged.current) {
      setImagesBase(undefined);
    }
    nothingChanged.current = false;
  }, [waitingPictures.suggestionId]);

  const waitingShown =
    imagesBase != null && imagesBase === waitingPictures.suggestionId;
  const imageDrafted = Boolean(categoryImageUrl || pickedLogo || logoRemoved);
  const waitingPicture =
    waitingShown && !imageDrafted ? waitingPictures.pictures[0] : undefined;

  const categoryPreviewSrc = useMemo(() => {
    if (categoryImageUrl) return categoryImageUrl;
    if (pickedLogo) return pickedLogo;
    if (logoRemoved) return undefined;
    if (waitingShown) return waitingPicture?.src || undefined;
    if (!imageUrl) return undefined;
    return getCategoryMediaUrl(imageUrl) ?? PRODUCT_IMAGE_FALLBACK;
  }, [
    categoryImageUrl,
    pickedLogo,
    logoRemoved,
    waitingShown,
    waitingPicture?.src,
    imageUrl,
  ]);

  const addEditCategoryCache = useCallback(
    async (formJson: {
      [k: string]: FormDataEntryValue;
    }): Promise<string | null> => {
      const firstCatId = await addEditCategory({
        type: dialogType,
        categoryImageFile,
        categoryImageUrl,
        removeImage: logoRemoved,
        imagesBase,
        formJson,
        setCategories,
        selectedCategoryId,
        categoryIdForEdit: dialogType === 'edit' ? editCategoryId : undefined,
        popular: popularChecked,
        accessToken,
        predecessorId,
      });
      return firstCatId;
    },
    [
      selectedCategoryId,
      editCategoryId,
      popularChecked,
      dialogType,
      accessToken,
      t,
      categoryImageFile,
      categoryImageUrl,
      logoRemoved,
      imagesBase,
      setCategories,
      predecessorId,
    ],
  );

  // A Helper can also put a category under one still waiting for approval.
  const newCategories = useWaitingNewThings('category');

  const flattenedCats = useMemo(() => {
    const flat = flattenCategories(categories);
    const options = [
      {
        id: HIGHEST_LEVEL_CATEGORY_ID,
        name: t('categoryParentRoot'),
        level: 0,
      },
      ...flat.map((cat) => ({
        ...cat,
        name: parseName(cat.name, router.locale ?? 'tk'),
      })),
    ].filter((cat) => cat.id !== editCategoryId);
    return mergeWaitingNewThings(options, newCategories, (thing, level) => ({
      id: thing.id,
      name: thing.label,
      level,
    }));
  }, [categories, router.locale, editCategoryId, newCategories]);

  return (
    <Dialog
      open
      fullScreen
      onClose={handleClose}
      component="form"
      onSubmit={async (event) => {
        event.preventDefault();
        setLoading(true);

        const formData = new FormData(
          event.currentTarget as unknown as HTMLFormElement,
        );
        const formJson = Object.fromEntries(formData.entries());
        try {
          const firstCatId = await addEditCategoryCache(formJson);
          if (selectedCategoryId == null && firstCatId != null) {
            setSelectedCategoryId(firstCatId);
          }
          onSuccess(
            dialogType === 'add' ? t('categoryCreated') : t('categoryUpdated'),
            'success',
          );
        } catch (error) {
          setLoading(false);
          // Sent for approval: the form is done, the admin layout says so.
          if (isSentForApproval(error)) {
            handleClose();
            return;
          }
          const msg = (error as Error).message;
          if (msg === 'helperNothingChanged') nothingChanged.current = true;
          // The admin layout already says why; the draft stays.
          if (isHelperRefusal(error)) return;
          onSuccess(
            t(serverMessageKey(msg) ?? 'categoryHierarchyUpdateError'),
            msg === POPULAR_ROOT_LIMIT_CODE ? 'warning' : 'error',
          );
          return;
        }

        setLoading(false);
        handleClose();
      }}
    >
      <DialogTitle className={addEditCategoriesDialogClasses.dialog.title}>
        {dialogType === 'add' ? t('addNewCategory') : t('editCategory')}
      </DialogTitle>
      <DialogContent sx={{ padding: 0 }}>
        <WaitingSuggestionsView
          data={suggestions}
          onWithdrawn={(card) => {
            if (card.id !== imagesBase) return;
            setImagesBase(undefined);
            resetImage(liveUrl);
          }}
          sx={{ mx: 2, mt: 1 }}
        />
        <Box className={addEditCategoriesDialogClasses.box.flex.gapP}>
          <Box className={addEditCategoriesDialogClasses.box.flex.gap}>
            <Typography>
              {t('categoryName')}
              <span style={{ color: 'red' }}>*</span>
            </Typography>
            <Autocomplete
              options={flattenedCats}
              getOptionLabel={(option) => {
                const prefix = '-'.repeat(option.level * 2);
                return `${prefix} ${option.name}`;
              }}
              value={
                flattenedCats.find((cat) => cat.id === predecessorId) ||
                flattenedCats[0]
              }
              onChange={(_, newValue) => {
                if (newValue) {
                  setPredecessorId(newValue.id);
                }
              }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label={t('categoryParent')}
                  className={addEditCategoriesDialogClasses.textField[platform]}
                />
              )}
              disableClearable
            />
            <TextField
              label={t('inTurkmen')}
              name="categoryNameInTurkmen"
              className={addEditCategoriesDialogClasses.textField[platform]}
              defaultValue={parsedCategoryName.tk ?? ''}
            />
            <TextField
              label={t('inTurkish')}
              name="categoryNameInTurkish"
              className={addEditCategoriesDialogClasses.textField[platform]}
              defaultValue={parsedCategoryName.tr ?? ''}
            />
            <TextField
              label={t('inCharjov')}
              name="categoryNameInCharjov"
              className={addEditCategoriesDialogClasses.textField[platform]}
              defaultValue={parsedCategoryName.ch ?? ''}
            />
            <TextField
              label={t('inRussian')}
              name="categoryNameInRussian"
              className={addEditCategoriesDialogClasses.textField[platform]}
              defaultValue={parsedCategoryName.ru ?? ''}
            />
            <TextField
              label={t('inEnglish')}
              name="categoryNameInEnglish"
              required
              className={addEditCategoriesDialogClasses.textField[platform]}
              defaultValue={parsedCategoryName.en ?? ''}
            />
            {predecessorId === HIGHEST_LEVEL_CATEGORY_ID && (
              <FormControlLabel
                control={
                  <Checkbox
                    checked={popularChecked}
                    onChange={(_, checked) => setPopularChecked(checked)}
                    color="primary"
                  />
                }
                label={t('categoryPopular')}
              />
            )}
          </Box>
          <Box className={addEditCategoriesDialogClasses.box.flex.gapFull}>
            <Typography>
              {`${t('categoryLogo')} `}
              <span
                style={{ fontSize: '12px' }}
              >{`(${t('notRequired')})`}</span>
            </Typography>
            {/* Not before it is known which picture to show: a change made
            to the live one meanwhile would replace the waiting one. */}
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
                {waitingShown && !imageDrafted && (
                  <Alert severity="warning">
                    {t(
                      waitingPicture
                        ? 'waitingPicturesNote'
                        : 'waitingPictureRemovalNote',
                    )}
                  </Alert>
                )}
                <Box
                  className={
                    addEditCategoriesDialogClasses.box.flex.list[platform]
                  }
                >
                  <Box
                    className={addEditCategoriesDialogClasses.box.flex.gapFull}
                  >
                    <Button
                      component="label"
                      role={undefined}
                      variant="contained"
                      tabIndex={-1}
                      startIcon={<CloudUploadIcon />}
                      sx={{ textTransform: 'none' }}
                      className={
                        addEditCategoriesDialogClasses.button[platform]
                      }
                    >
                      {t('uploadCategoryImage')}
                      <VisuallyHiddenInput
                        type="file"
                        name="categoryImage"
                        accept="image/*"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          setCategoryImageFile(file);
                          setPickedLogo(undefined);
                          if (file) {
                            // A URL left in the field would win over the file.
                            setUrlText('');
                            const reader = new FileReader();
                            reader.onload = () => {
                              setPickedLogo(reader.result as string);
                            };
                            reader.readAsDataURL(file);
                          }
                          event.target.value = '';
                        }}
                      />
                    </Button>
                    <Box sx={{ width: '100%' }}>
                      <TextField
                        label={t('categoryImageURL')}
                        className={
                          addEditCategoriesDialogClasses.imgTxtField[platform]
                        }
                        // The browser refuses to submit an unfinished URL.
                        type="url"
                        value={urlText}
                        onChange={(event) => setUrlText(event.target.value)}
                      />
                    </Box>
                  </Box>
                  {(categoryPreviewSrc != null || waitingPicture != null) && (
                    <Box className={addEditCategoriesDialogClasses.box.item}>
                      {categoryPreviewSrc != null && (
                        <img
                          alt={t('categoryLogo')}
                          src={categoryPreviewSrc}
                          width={200}
                          style={{ maxWidth: '100%' }}
                          onError={(error) => {
                            error.currentTarget.onerror = null;
                            error.currentTarget.src = PRODUCT_IMAGE_FALLBACK;
                          }}
                        />
                      )}
                      {/* The waiting picture while it loads, or if it cannot. */}
                      {categoryPreviewSrc == null &&
                        (waitingPicture?.unavailable ? (
                          <BrokenImageOutlined
                            color="disabled"
                            titleAccess={t('approvalPictureUnavailable')}
                          />
                        ) : (
                          <CircularProgress size={24} />
                        ))}
                      <IconButton
                        aria-label={t('delete')}
                        sx={{ minWidth: 44, minHeight: 44 }}
                        className={addEditCategoriesDialogClasses.icon}
                        onClick={() => {
                          setPickedLogo(undefined);
                          setUrlText('');
                          setCategoryImageFile(undefined);
                          setLogoRemoved(true);
                        }}
                      >
                        <DeleteOutlined fontSize="medium" color="error" />
                      </IconButton>
                    </Box>
                  )}
                </Box>
              </>
            )}
          </Box>
        </Box>
      </DialogContent>
      <DialogActions className={addEditCategoriesDialogClasses.dialog.actions}>
        <Button variant="contained" color="error" onClick={handleClose}>
          {t('cancel')}
        </Button>
        <LoadingButton loading={loading} variant="contained" type="submit">
          {t('submit')}
        </LoadingButton>
      </DialogActions>
    </Dialog>
  );
}
