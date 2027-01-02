import { trimName } from '@/lib/trimName';
import { canViewAdminPanel, isStaffGrade } from '@/lib/roles';
import { SearchBar } from '@/pages/components/Appbar';
import DeleteDialog from '@/pages/components/DeleteDialog';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { fetchBrands } from '@/pages/lib/apis';
import { groupColorsByBrand } from '@/pages/lib/colorGroups';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { BrandProps, SnackbarProps } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import AddColor from '@/pages/product/components/AddColor';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteIcon from '@mui/icons-material/Delete';
import {
  Alert,
  Box,
  Button,
  IconButton,
  MenuItem,
  Select,
  Snackbar,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { Color } from '@prisma/client';
import { useTranslations } from 'next-intl';
import { Fragment, useEffect, useState } from 'react';

const ALL_BRANDS = 'all';
const NO_BRAND = 'none';

export const getServerSideProps = adminServerSideProps();

export default function UpdateColors() {
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const t = useTranslations();
  const { user, accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();

  const [colors, setColors] = useState<Color[]>([]);
  const [updatedColors, setUpdatedColors] = useState<{ [id: string]: Color }>(
    {},
  );
  const [hoveredColor, setHoveredColor] = useState<string>();
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [selectedColor, setSelectedColor] = useState<string>();
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [snackbarOpen, setSnackbarOpen] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState<SnackbarProps>();
  const [searchKeyword, setSearchKeyword] = useState('');
  const [brands, setBrands] = useState<BrandProps[]>([]);
  const [brandFilter, setBrandFilter] = useState(ALL_BRANDS);

  // A Helper only looks: search, brand filter and copying an ID still work.
  const canEdit = isStaffGrade(user?.grade);

  const notify = (message: string, severity: SnackbarProps['severity']) => {
    setSnackbarOpen(true);
    setSnackbarMessage({ message, severity });
  };

  useEffect(() => {
    if (!accessToken) return;
    (async () => {
      const res = await fetchWithCreds<Color[]>({
        accessToken,
        path: '/api/colors',
        method: 'GET',
      });
      if (res.success && res.data != null) {
        setColors(res.data);
      } else {
        notify('fetchColorsError', 'error');
      }
    })();
  }, [accessToken]);

  useEffect(() => {
    (async () => setBrands(await fetchBrands()))();
  }, []);

  const handleFieldChange = (
    id: string,
    field: 'name' | 'hex' | 'brandId',
    value: string | null,
  ) => {
    setUpdatedColors((prev) => {
      const base = prev[id] ?? colors.find((c) => c.id === id)!;
      return { ...prev, [id]: { ...base, [field]: value } };
    });
  };

  const handleSave = async () => {
    const colorPairs = Object.values(updatedColors);
    if (colorPairs.length === 0) return;
    const { success, message } = await fetchWithCreds<Color[]>({
      accessToken,
      path: '/api/colors',
      method: 'PUT',
      body: { colorPairs },
    });
    if (success) {
      // The server saves a changed name trimmed.
      setColors((prev) =>
        prev.map((c) => {
          const saved = updatedColors[c.id];
          if (saved == null) return c;
          return saved.name === c.name
            ? saved
            : { ...saved, name: trimName(saved.name) };
        }),
      );
      setUpdatedColors({});
      notify('colorsUpdated', 'success');
    } else {
      notify(
        message === 'colorExists' ||
          message === 'colorNotFound' ||
          message === 'invalidColorHex' ||
          message === 'emptyField'
          ? message
          : 'updateColorsError',
        'error',
      );
    }
  };

  const knownBrandIds = new Set(brands.map((b) => b.id));
  const filteredColors = colors.filter((c) => {
    if (!c.name.toLowerCase().includes(searchKeyword.toLowerCase())) {
      return false;
    }
    if (brandFilter === ALL_BRANDS) return true;
    const isUnbranded = c.brandId == null || !knownBrandIds.has(c.brandId);
    if (brandFilter === NO_BRAND) return isUnbranded;
    return c.brandId === brandFilter;
  });
  const colorGroups = groupColorsByBrand(filteredColors, brands);
  const sortedBrands = [...brands].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <AdminLayout titleKey="adminNavColors">
      {canViewAdminPanel(user?.grade) && (
        <Box
          sx={{
            px: isMdUp ? 4 : 1,
          }}
          className="flex flex-col gap-8 w-full h-full"
        >
          <Box className="flex flex-col gap-2 w-full max-w-[600px] pl-2">
            <Box className="w-full">
              <SearchBar
                handleSearch={async () => {}}
                setSearchKeyword={setSearchKeyword}
                searchPlaceholder={t('search')}
                searchKeyword={searchKeyword}
                width="100%"
              />
            </Box>
            <Select
              size="small"
              value={brandFilter}
              onChange={(e) => setBrandFilter(e.target.value)}
              className="w-full"
            >
              <MenuItem value={ALL_BRANDS}>{t('allBrands')}</MenuItem>
              <MenuItem value={NO_BRAND}>{t('noBrand')}</MenuItem>
              {sortedBrands.map((brand) => (
                <MenuItem value={brand.id} key={brand.id}>
                  {brand.name}
                </MenuItem>
              ))}
            </Select>
            {canEdit && (
              <Box className="flex flex-row gap-2 w-full">
                <Button
                  variant="contained"
                  sx={{
                    textTransform: 'none',
                    fontSize: isMdUp ? 18 : 16,
                    height: isMdUp ? 52 : 42,
                    width: 120,
                  }}
                  onClick={() => setShowCreateDialog(true)}
                >
                  <Typography>{t('addColor')}</Typography>
                </Button>
                {Object.keys(updatedColors).length > 0 && (
                  <Button
                    variant="contained"
                    sx={{
                      textTransform: 'none',
                      fontSize: isMdUp ? 18 : 16,
                      height: isMdUp ? 52 : 42,
                    }}
                    onClick={handleSave}
                  >
                    <Typography>{t('save')}</Typography>
                  </Button>
                )}
              </Box>
            )}
          </Box>

          {/* The table is wider than a phone: it scrolls, not the page. */}
          {filteredColors.length > 0 && (
            <Box sx={{ overflowX: 'auto', maxWidth: '100%' }}>
              <Table sx={{ minWidth: 640 }}>
                <TableHead>
                  <TableRow>
                    {[t('colorName'), t('color'), t('brand'), 'ID'].map(
                      (header) => (
                        <TableCell key={header}>
                          <Typography
                            fontWeight={600}
                            fontSize={isMdUp ? 18 : 16}
                          >
                            {header}
                          </Typography>
                        </TableCell>
                      ),
                    )}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {colorGroups.map((group) => (
                    <Fragment key={group.brandId ?? NO_BRAND}>
                      <TableRow>
                        <TableCell
                          colSpan={4}
                          sx={{ bgcolor: 'action.hover', py: 1 }}
                        >
                          <Typography fontWeight={600}>
                            {`${group.brandName ?? t('noBrand')} (${group.colors.length})`}
                          </Typography>
                        </TableCell>
                      </TableRow>
                      {group.colors.map((saved) => {
                        const color = updatedColors[saved.id] ?? saved;
                        return (
                          <TableRow
                            key={color.id}
                            onMouseOver={() => setHoveredColor(color.id)}
                            onMouseOut={() => setHoveredColor(undefined)}
                          >
                            <TableCell className="relative">
                              {canEdit && hoveredColor === color.id && (
                                <IconButton
                                  className="absolute -left-4 top-1"
                                  onClick={() => {
                                    setSelectedColor(color.id);
                                    setShowDeleteDialog(true);
                                  }}
                                >
                                  <DeleteIcon color="error" />
                                </IconButton>
                              )}
                              <TextField
                                variant="standard"
                                value={color.name}
                                inputProps={{ readOnly: !canEdit }}
                                onChange={(e) =>
                                  handleFieldChange(
                                    color.id,
                                    'name',
                                    e.target.value,
                                  )
                                }
                              />
                            </TableCell>
                            <TableCell>
                              <Box className="flex flex-row gap-2 items-center">
                                <input
                                  type="color"
                                  disabled={!canEdit}
                                  value={color.hex}
                                  onChange={(e) =>
                                    handleFieldChange(
                                      color.id,
                                      'hex',
                                      e.target.value,
                                    )
                                  }
                                  style={{
                                    width: 36,
                                    height: 36,
                                    border: 'none',
                                    background: 'none',
                                    cursor: canEdit ? 'pointer' : 'default',
                                  }}
                                />
                                <TextField
                                  variant="standard"
                                  value={color.hex}
                                  inputProps={{ readOnly: !canEdit }}
                                  onChange={(e) =>
                                    handleFieldChange(
                                      color.id,
                                      'hex',
                                      e.target.value,
                                    )
                                  }
                                />
                              </Box>
                            </TableCell>
                            <TableCell>
                              <Select
                                size="small"
                                variant="standard"
                                displayEmpty
                                readOnly={!canEdit}
                                value={
                                  color.brandId != null &&
                                  knownBrandIds.has(color.brandId)
                                    ? color.brandId
                                    : ''
                                }
                                onChange={(e) =>
                                  handleFieldChange(
                                    color.id,
                                    'brandId',
                                    e.target.value || null,
                                  )
                                }
                                sx={{ minWidth: 120 }}
                              >
                                <MenuItem value="">
                                  <em>{t('noBrand')}</em>
                                </MenuItem>
                                {sortedBrands.map((brand) => (
                                  <MenuItem value={brand.id} key={brand.id}>
                                    {brand.name}
                                  </MenuItem>
                                ))}
                              </Select>
                            </TableCell>
                            <TableCell className="relative">
                              {hoveredColor === color.id && (
                                <IconButton
                                  className="absolute -left-4 top-1"
                                  onClick={async () => {
                                    try {
                                      await navigator.clipboard.writeText(
                                        color.id,
                                      );
                                      notify('copied', 'success');
                                    } catch (error) {
                                      console.error(error);
                                      notify('copyFailed', 'error');
                                    }
                                  }}
                                >
                                  <ContentCopyIcon color="primary" />
                                </IconButton>
                              )}
                              {color.id}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
            </Box>
          )}

          <Snackbar
            open={snackbarOpen}
            autoHideDuration={6000}
            onClose={(_, reason) => {
              if (reason === 'clickaway') return;
              setSnackbarOpen(false);
            }}
          >
            <Alert
              onClose={() => setSnackbarOpen(false)}
              severity={snackbarMessage?.severity}
              variant="filled"
              sx={{ width: '100%' }}
            >
              {snackbarMessage?.message && t(snackbarMessage.message)}
            </Alert>
          </Snackbar>

          {showDeleteDialog && (
            <DeleteDialog
              title={t('deleteColor')}
              description={t('confirmDeleteColor')}
              blueButtonText={t('cancel')}
              redButtonText={t('delete')}
              handleClose={async () => setShowDeleteDialog(false)}
              handleDelete={async () => {
                if (selectedColor == null) return;
                try {
                  const { success } = await fetchWithCreds<Color>({
                    accessToken,
                    path: `/api/colors?id=${selectedColor}`,
                    method: 'DELETE',
                  });
                  if (success) {
                    setColors((prev) =>
                      prev.filter((c) => c.id !== selectedColor),
                    );
                    // A pending edit for the deleted color would make every
                    // later save fail with colorNotFound.
                    setUpdatedColors((prev) => {
                      const next = { ...prev };
                      delete next[selectedColor];
                      return next;
                    });
                    notify('colorDeleteSuccess', 'success');
                  } else {
                    notify('colorDeleteFailed', 'error');
                  }
                } catch (error) {
                  console.error(error);
                  notify('colorDeleteFailed', 'error');
                } finally {
                  setShowDeleteDialog(false);
                }
              }}
            />
          )}

          {showCreateDialog && (
            <AddColor
              brands={brands}
              initialBrandId={
                brandFilter !== ALL_BRANDS && brandFilter !== NO_BRAND
                  ? brandFilter
                  : undefined
              }
              handleClose={() => setShowCreateDialog(false)}
              handleCreate={async (typedName, hex, brandId) => {
                const name = trimName(typedName);
                if (name === '' || hex === '') {
                  notify('emptyField', 'error');
                  return false;
                }
                if (
                  colors.some(
                    (c) =>
                      (c.brandId ?? null) === brandId &&
                      (trimName(c.name) === name || c.hex === hex),
                  )
                ) {
                  notify('colorExists', 'error');
                  return false;
                }
                try {
                  const { success, data, message } =
                    await fetchWithCreds<Color>({
                      accessToken,
                      path: '/api/colors',
                      method: 'POST',
                      body: { name, hex, brandId },
                    });
                  if (success && data) {
                    setColors((prev) => [data, ...prev]);
                    notify('colorCreateSuccess', 'success');
                    return true;
                  }
                  notify(
                    message === 'colorExists' || message === 'invalidColorHex'
                      ? message
                      : 'colorCreateFailed',
                    'error',
                  );
                  return false;
                } catch (error) {
                  console.error(error);
                  notify('colorCreateFailed', 'error');
                  return false;
                }
              }}
            />
          )}
        </Box>
      )}
    </AdminLayout>
  );
}
