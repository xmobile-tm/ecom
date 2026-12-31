import {
  conditionKey,
  deviceKey,
  SECOND_HAND_CONDITIONS,
  SECOND_HAND_DEVICES,
  SECOND_HAND_SELLERS,
  type Condition,
  type Device,
  type Seller,
} from '@/lib/secondHand/fields';
import type {
  SecondHandFilters as SecondHandFiltersType,
  SecondHandSort,
} from '@/lib/secondHand/types';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { secondHandClasses } from '@/styles/classMaps/secondHand';
import { fontClassName } from '@/styles/theme';
import { Box } from '@mui/material';
import { SlidersHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { type FormEvent, useEffect, useRef, useState } from 'react';

export interface SecondHandBrandOption {
  id: string;
  name: string;
}

export function filtersToQuery(
  filters: Partial<Omit<SecondHandFiltersType, 'page'>>,
  page?: number,
): Record<string, string> {
  const query: Record<string, string> = {};
  if (filters.device) query.device = filters.device;
  if (filters.brandId) query.brandId = filters.brandId;
  if (filters.condition) query.condition = filters.condition;
  if (filters.seller) query.seller = filters.seller;
  if (filters.minPrice != null) query.minPrice = String(filters.minPrice);
  if (filters.maxPrice != null) query.maxPrice = String(filters.maxPrice);
  if (filters.sort && filters.sort !== 'newest') query.sort = filters.sort;
  if (page != null && page > 1) query.page = String(page);
  return query;
}

export function buildSecondHandHref(
  filters: Partial<Omit<SecondHandFiltersType, 'page'>>,
  page?: number,
): string {
  const params = new URLSearchParams(filtersToQuery(filters, page)).toString();
  return params ? `/second-hand?${params}` : '/second-hand';
}

function parsePriceInput(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const num = Math.floor(Number(trimmed));
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return num;
}

interface SecondHandFiltersProps {
  filters: SecondHandFiltersType;
  brands: SecondHandBrandOption[];
}

export default function SecondHandFilters({
  filters,
  brands,
}: SecondHandFiltersProps) {
  const t = useTranslations();
  const router = useRouter();
  const platform = usePlatform();
  const classes = secondHandClasses.filters;

  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [minPriceText, setMinPriceText] = useState(
    filters.minPrice != null ? String(filters.minPrice) : '',
  );
  const [maxPriceText, setMaxPriceText] = useState(
    filters.maxPrice != null ? String(filters.maxPrice) : '',
  );
  const minPriceRef = useRef(minPriceText);
  const maxPriceRef = useRef(maxPriceText);

  useEffect(() => {
    const nextMin = filters.minPrice != null ? String(filters.minPrice) : '';
    const nextMax = filters.maxPrice != null ? String(filters.maxPrice) : '';
    minPriceRef.current = nextMin;
    maxPriceRef.current = nextMax;
    setMinPriceText(nextMin);
    setMaxPriceText(nextMax);
  }, [filters.minPrice, filters.maxPrice]);

  const pushFilters = (patch: Partial<Omit<SecondHandFiltersType, 'page'>>) => {
    const next: Omit<SecondHandFiltersType, 'page'> = {
      device: filters.device,
      brandId: filters.brandId,
      condition: filters.condition,
      seller: filters.seller,
      minPrice: parsePriceInput(minPriceRef.current),
      maxPrice: parsePriceInput(maxPriceRef.current),
      sort: filters.sort,
      ...patch,
    };
    router.push({
      pathname: '/second-hand',
      query: filtersToQuery(next),
    });
  };

  const commitPrice = (
    nextMin = minPriceRef.current,
    nextMax = maxPriceRef.current,
  ) => {
    const parsedMin = parsePriceInput(nextMin);
    const parsedMax = parsePriceInput(nextMax);
    if (parsedMin === filters.minPrice && parsedMax === filters.maxPrice) {
      return;
    }
    pushFilters({ minPrice: parsedMin, maxPrice: parsedMax });
  };

  const handlePriceSubmit = (e: FormEvent) => {
    e.preventDefault();
    commitPrice();
  };

  const activePanelCount =
    (filters.brandId ? 1 : 0) +
    (filters.condition ? 1 : 0) +
    (filters.seller ? 1 : 0) +
    (filters.minPrice != null || filters.maxPrice != null ? 1 : 0);

  const hasActiveFilters = Boolean(
    filters.device || activePanelCount > 0 || filters.sort !== 'newest',
  );

  const detailControls = (
    <>
      <Box className={classes.field}>
        <label
          htmlFor="sh-filter-brand"
          className={`${fontClassName.className} ${classes.label}`}
        >
          {t('brand')}
        </label>
        <select
          id="sh-filter-brand"
          value={filters.brandId ?? ''}
          onChange={(e) =>
            pushFilters({ brandId: e.target.value || undefined })
          }
          className={`${fontClassName.className} ${classes.select}`}
        >
          <option value="">{t('secondHandAny')}</option>
          {brands.map((brand) => (
            <option key={brand.id} value={brand.id}>
              {brand.name}
            </option>
          ))}
        </select>
      </Box>

      <Box className={classes.field}>
        <label
          htmlFor="sh-filter-condition"
          className={`${fontClassName.className} ${classes.label}`}
        >
          {t('secondHandCondition')}
        </label>
        <select
          id="sh-filter-condition"
          value={filters.condition ?? ''}
          onChange={(e) =>
            pushFilters({
              condition: (e.target.value || undefined) as Condition | undefined,
            })
          }
          className={`${fontClassName.className} ${classes.select}`}
        >
          <option value="">{t('secondHandAny')}</option>
          {SECOND_HAND_CONDITIONS.map((condition) => (
            <option key={condition} value={condition}>
              {t(conditionKey(condition))}
            </option>
          ))}
        </select>
      </Box>

      <Box className={classes.field}>
        <label
          htmlFor="sh-filter-seller"
          className={`${fontClassName.className} ${classes.label}`}
        >
          {t('secondHandSeller')}
        </label>
        <select
          id="sh-filter-seller"
          value={filters.seller ?? ''}
          onChange={(e) =>
            pushFilters({
              seller: (e.target.value || undefined) as Seller | undefined,
            })
          }
          className={`${fontClassName.className} ${classes.select}`}
        >
          <option value="">{t('secondHandAny')}</option>
          {SECOND_HAND_SELLERS.map((seller) => (
            <option key={seller} value={seller}>
              {seller === 'XMOBILE'
                ? t('secondHandSoldByXmobile')
                : t('secondHandPrivateSeller')}
            </option>
          ))}
        </select>
      </Box>

      <Box className={classes.priceGroup}>
        <Box className={classes.field}>
          <label
            htmlFor="sh-filter-min-price"
            className={`${fontClassName.className} ${classes.label}`}
          >
            {t('secondHandPriceFrom')}
          </label>
          <input
            id="sh-filter-min-price"
            type="number"
            inputMode="numeric"
            min={0}
            value={minPriceText}
            placeholder={t('secondHandPriceFrom')}
            onChange={(e) => {
              minPriceRef.current = e.target.value;
              setMinPriceText(e.target.value);
            }}
            onBlur={() => commitPrice()}
            className={`${fontClassName.className} ${classes.priceInput}`}
          />
        </Box>
        <Box className={classes.field}>
          <label
            htmlFor="sh-filter-max-price"
            className={`${fontClassName.className} ${classes.label}`}
          >
            {t('secondHandPriceTo')}
          </label>
          <input
            id="sh-filter-max-price"
            type="number"
            inputMode="numeric"
            min={0}
            value={maxPriceText}
            placeholder={t('secondHandPriceTo')}
            onChange={(e) => {
              maxPriceRef.current = e.target.value;
              setMaxPriceText(e.target.value);
            }}
            onBlur={() => commitPrice()}
            className={`${fontClassName.className} ${classes.priceInput}`}
          />
        </Box>
      </Box>
    </>
  );

  const sortOptions = (
    <>
      <option value="newest">{t('secondHandSortNewest')}</option>
      <option value="cheap">{t('secondHandSortCheap')}</option>
      <option value="expensive">{t('secondHandSortExpensive')}</option>
    </>
  );

  return (
    <Box className={classes.wrap[platform]}>
      <Box
        role="group"
        aria-label={t('secondHandDevice')}
        className={classes.chipRow[platform]}
      >
        <button
          type="button"
          aria-pressed={!filters.device}
          onClick={() => pushFilters({ device: undefined })}
          className={`${fontClassName.className} ${classes.chipBase[platform]} ${
            !filters.device ? classes.chipActive : classes.chipIdle
          }`}
        >
          {t('secondHandAny')}
        </button>
        {SECOND_HAND_DEVICES.map((device: Device) => {
          const active = filters.device === device;
          return (
            <button
              key={device}
              type="button"
              aria-pressed={active}
              onClick={() =>
                pushFilters({ device: active ? undefined : device })
              }
              className={`${fontClassName.className} ${classes.chipBase[platform]} ${
                active ? classes.chipActive : classes.chipIdle
              }`}
            >
              {t(deviceKey(device))}
            </button>
          );
        })}
      </Box>

      {platform === 'mobile' ? (
        <>
          <Box className={classes.mobileBar}>
            <button
              type="button"
              aria-expanded={mobileFiltersOpen}
              aria-controls="sh-mobile-filters-panel"
              onClick={() => setMobileFiltersOpen((open) => !open)}
              className={`${fontClassName.className} ${classes.filterToggle} ${
                mobileFiltersOpen || activePanelCount > 0
                  ? classes.filterToggleActive
                  : ''
              }`}
            >
              <SlidersHorizontal className={classes.filterToggleIcon} />
              <span>{t('filters')}</span>
              {activePanelCount > 0 && (
                <span className={classes.filterBadge}>{activePanelCount}</span>
              )}
            </button>

            <select
              id="sh-filter-sort"
              aria-label={t('sortBy')}
              value={filters.sort}
              onChange={(e) =>
                pushFilters({ sort: e.target.value as SecondHandSort })
              }
              className={`${fontClassName.className} ${classes.mobileSort}`}
            >
              {sortOptions}
            </select>
          </Box>

          {mobileFiltersOpen && (
            <form
              id="sh-mobile-filters-panel"
              onSubmit={handlePriceSubmit}
              className={classes.mobilePanel}
            >
              {detailControls}
            </form>
          )}
        </>
      ) : (
        <form onSubmit={handlePriceSubmit} className={classes.controlsGrid.web}>
          {detailControls}

          <Box className={classes.field}>
            <label
              htmlFor="sh-filter-sort"
              className={`${fontClassName.className} ${classes.label}`}
            >
              {t('sortBy')}
            </label>
            <select
              id="sh-filter-sort"
              value={filters.sort}
              onChange={(e) =>
                pushFilters({ sort: e.target.value as SecondHandSort })
              }
              className={`${fontClassName.className} ${classes.select}`}
            >
              {sortOptions}
            </select>
          </Box>
        </form>
      )}

      {hasActiveFilters && (
        <Box className={classes.clearRow}>
          <Link
            href="/second-hand"
            className={`${fontClassName.className} ${classes.clearLink}`}
          >
            {t('secondHandClearFilters')}
          </Link>
        </Box>
      )}
    </Box>
  );
}
