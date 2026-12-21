import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { BrandProps } from '@/pages/lib/types';
import { flattenCategories } from '@/pages/product/components/categoryOptions';
import {
  ALL_BRANDS_OPTION,
  ALL_CATEGORIES_OPTION,
  buildBrandPriceSections,
  buildPriceSections,
  cascadeCategorySelection,
  defaultBrandPriceListFileName,
  defaultPriceListFileName,
  type PriceListSection,
  toggleAllBrands,
  toggleAllCategories,
} from '@/pages/admin/prices/priceList/lib';
import {
  Checkbox,
  FormControl,
  InputLabel,
  ListItemText,
  MenuItem,
  Select,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { Prices } from '@prisma/client';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useEffect, useMemo, useState } from 'react';

/** Which grouping the download uses — one dropdown is shown at a time. */
export type PriceListMode = 'category' | 'brand';

export interface PriceSelection {
  mode: PriceListMode;
  setMode: (mode: PriceListMode) => void;
  selectedCategories: string[];
  setSelectedCategories: (update: (previous: string[]) => string[]) => void;
  selectedBrands: string[];
  setSelectedBrands: (update: (previous: string[]) => string[]) => void;
  brands: BrandProps[];
  sections: PriceListSection[];
  priceCount: number;
  fileName: string;
  setFileName: (name: string) => void;
}

/**
 * The category / brand pick behind a price-list download, and the sections and
 * file name it leads to. `includeOutOfStock` and `uniquePrices` are the bulk
 * upload sheet's: the plain price list only shows what can be bought, and may
 * repeat a price under each brand that sells it.
 */
export function usePriceSelection({
  allPrices,
  brands,
  brandPriceIds,
  includeOutOfStock = false,
  uniquePrices = false,
}: {
  allPrices: Prices[];
  brands: BrandProps[];
  brandPriceIds: Record<string, string[]>;
  includeOutOfStock?: boolean;
  uniquePrices?: boolean;
}): PriceSelection {
  const router = useRouter();
  const locale = router.locale ?? 'tk';
  const { categories } = useCategoryContext();
  const [mode, setMode] = useState<PriceListMode>('category');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedBrands, setSelectedBrands] = useState<string[]>([]);
  const [fileName, setFileNameState] = useState('');
  const [fileNameEdited, setFileNameEdited] = useState(false);

  const sections = useMemo(
    () =>
      mode === 'brand'
        ? buildBrandPriceSections(
            allPrices,
            brands,
            selectedBrands,
            brandPriceIds,
            { includeOutOfStock, uniquePrices },
          )
        : buildPriceSections(
            allPrices,
            categories,
            selectedCategories,
            locale,
            {
              includeOutOfStock,
            },
          ),
    [
      mode,
      allPrices,
      brands,
      selectedBrands,
      brandPriceIds,
      categories,
      selectedCategories,
      locale,
      includeOutOfStock,
      uniquePrices,
    ],
  );

  const priceCount = sections.reduce(
    (total, section) => total + section.prices.length,
    0,
  );

  const suggestedFileName = useMemo(
    () =>
      mode === 'brand'
        ? defaultBrandPriceListFileName(brands, selectedBrands, new Date())
        : defaultPriceListFileName(
            categories,
            selectedCategories,
            locale,
            new Date(),
          ),
    [mode, brands, selectedBrands, categories, selectedCategories, locale],
  );

  // The box follows the selection until it is typed in, and then stops: a name
  // someone wrote by hand must survive the next category click.
  useEffect(() => {
    if (!fileNameEdited) setFileNameState(suggestedFileName);
  }, [suggestedFileName, fileNameEdited]);

  return {
    mode,
    setMode,
    selectedCategories,
    setSelectedCategories,
    selectedBrands,
    setSelectedBrands,
    brands,
    sections,
    priceCount,
    fileName,
    setFileName: (name: string) => {
      setFileNameEdited(true);
      setFileNameState(name);
    },
  };
}

/**
 * The grouping toggle, the category or brand dropdown, the file-name box and
 * the "N prices in M categories" line, as the price-list page shows them.
 */
export function PriceSelectionFields({
  selection,
}: {
  selection: PriceSelection;
}) {
  const router = useRouter();
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const t = useTranslations();
  const { categories } = useCategoryContext();
  const {
    mode,
    setMode,
    selectedCategories,
    setSelectedCategories,
    selectedBrands,
    setSelectedBrands,
    brands,
    sections,
    priceCount,
    fileName,
    setFileName,
  } = selection;

  const flattenedCats = useMemo(
    () => flattenCategories(categories, router.locale ?? 'tk'),
    [categories, router.locale],
  );

  return (
    <>
      <ToggleButtonGroup
        exclusive
        size="small"
        value={mode}
        // `null` arrives when the active button is clicked again; keeping
        // the current mode stops the page from having no grouping at all.
        onChange={(_, next: PriceListMode | null) => {
          if (next != null) setMode(next);
        }}
        sx={{ width: 'fit-content' }}
      >
        <ToggleButton value="category" sx={{ textTransform: 'none' }}>
          {t('priceListByCategory')}
        </ToggleButton>
        <ToggleButton value="brand" sx={{ textTransform: 'none' }}>
          {t('priceListByBrand')}
        </ToggleButton>
      </ToggleButtonGroup>

      {mode === 'brand' ? (
        <FormControl sx={{ maxWidth: 480 }} size="small">
          <InputLabel>{t('brands')}</InputLabel>
          <Select
            multiple
            value={selectedBrands}
            label={t('brands')}
            onChange={(event) =>
              setSelectedBrands((previous) => {
                const next =
                  typeof event.target.value === 'string'
                    ? event.target.value.split(',')
                    : event.target.value;
                // Brands do not nest, so there is no cascade here: the
                // select-all row is the only value that is not a brand id.
                return next.includes(ALL_BRANDS_OPTION)
                  ? toggleAllBrands(brands, previous)
                  : next;
              })
            }
            renderValue={(selected) =>
              brands
                .filter((brand) => selected.includes(brand.id))
                .map((brand) => brand.name)
                .join(', ')
            }
          >
            <MenuItem value={ALL_BRANDS_OPTION} divider>
              <Checkbox
                checked={
                  brands.length > 0 && selectedBrands.length === brands.length
                }
                indeterminate={
                  selectedBrands.length > 0 &&
                  selectedBrands.length < brands.length
                }
                size="small"
              />
              <ListItemText
                primary={t('selectAllBrands')}
                primaryTypographyProps={{ fontWeight: 600 }}
              />
            </MenuItem>
            {brands.map((brand) => (
              <MenuItem key={brand.id} value={brand.id}>
                <Checkbox
                  checked={selectedBrands.includes(brand.id)}
                  size="small"
                />
                <ListItemText primary={brand.name} />
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      ) : (
        <FormControl sx={{ maxWidth: 480 }} size="small">
          <InputLabel>{t('categories')}</InputLabel>
          <Select
            multiple
            value={selectedCategories}
            label={t('categories')}
            onChange={(event) =>
              setSelectedCategories((previous) => {
                const next =
                  typeof event.target.value === 'string'
                    ? event.target.value.split(',')
                    : event.target.value;
                // The select-all row is not a category: it never reaches the
                // cascade, it replaces the selection outright.
                return next.includes(ALL_CATEGORIES_OPTION)
                  ? toggleAllCategories(categories, previous)
                  : cascadeCategorySelection(categories, previous, next);
              })
            }
            renderValue={(selected) =>
              flattenedCats
                .filter((option) => selected.includes(option.id))
                .map((option) => option.name)
                .join(', ')
            }
          >
            <MenuItem value={ALL_CATEGORIES_OPTION} divider>
              <Checkbox
                checked={
                  flattenedCats.length > 0 &&
                  selectedCategories.length === flattenedCats.length
                }
                indeterminate={
                  selectedCategories.length > 0 &&
                  selectedCategories.length < flattenedCats.length
                }
                size="small"
              />
              <ListItemText
                primary={t('selectAllCategories')}
                primaryTypographyProps={{ fontWeight: 600 }}
              />
            </MenuItem>
            {flattenedCats.map((option) => (
              <MenuItem
                key={option.id}
                value={option.id}
                sx={{ pl: 2 + option.depth * 1.5 }}
              >
                <Checkbox
                  checked={selectedCategories.includes(option.id)}
                  size="small"
                />
                <ListItemText primary={option.name} />
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      )}

      <TextField
        label={t('priceListFileName')}
        size="small"
        sx={{ maxWidth: 480 }}
        value={fileName}
        onChange={(event) => setFileName(event.target.value)}
        InputProps={{ endAdornment: '.xlsx' }}
      />

      <Typography fontSize={isMdUp ? 16 : 14}>
        {mode === 'brand'
          ? t('priceListSelectedCountBrands', {
              prices: priceCount,
              brands: sections.length,
            })
          : t('priceListSelectedCount', {
              prices: priceCount,
              categories: sections.length,
            })}
      </Typography>
    </>
  );
}
