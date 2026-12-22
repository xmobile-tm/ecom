import { useFetchWithCreds } from '@/pages/lib/fetch';
import { BrandProps } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import type { PriceListRate } from '@/pages/admin/prices/priceList/lib';
import { Prices } from '@prisma/client';
import { useCallback, useEffect, useState } from 'react';

export interface PriceListData {
  allPrices: Prices[];
  rates: PriceListRate[];
  brands: BrandProps[];
  /** brandId -> ids of the prices that brand's products reference. */
  brandPriceIds: Record<string, string[]>;
  /** Fetches only the prices again, e.g. after a bulk upload saved some. */
  reloadPrices: () => Promise<void>;
}

/**
 * What a price-list download needs: every price, the TMT rates the sheet prices
 * rows against, and the brands with the prices each one reaches. Shared by the
 * price-list page and the bulk upload page's Prices tab. `onError` gets an i18n
 * key per failing part, so one broken request does not hide the rest.
 */
export function usePriceListData(
  onError: (messageKey: string) => void,
): PriceListData {
  const { accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const [allPrices, setAllPrices] = useState<Prices[]>([]);
  const [rates, setRates] = useState<PriceListRate[]>([]);
  const [brands, setBrands] = useState<BrandProps[]>([]);
  // Derived server-side because prices carry no brand of their own.
  const [brandPriceIds, setBrandPriceIds] = useState<Record<string, string[]>>(
    {},
  );

  const loadPrices = useCallback(async () => {
    if (!accessToken) return;
    const pricesResponse = await fetchWithCreds<Prices[]>({
      accessToken,
      path: '/api/prices',
      method: 'GET',
    });
    if (pricesResponse.success && pricesResponse.data != null) {
      setAllPrices(pricesResponse.data);
    } else {
      console.error(pricesResponse.message);
      onError('fetchPricesError');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  useEffect(() => {
    if (accessToken) {
      (async () => {
        await loadPrices();

        // The sheet prices its rows by formula against these rates, so the
        // download stays blocked until they load. Its own try keeps a network
        // failure here from taking the brand data down with it.
        try {
          const ratesResponse = await fetchWithCreds<
            (PriceListRate & { currency: string })[]
          >({
            accessToken,
            path: '/api/prices/rate',
            method: 'GET',
          });
          const tmtRates =
            ratesResponse.success && ratesResponse.data != null
              ? ratesResponse.data.filter(
                  (rate) => String(rate.currency) === 'TMT',
                )
              : [];
          if (tmtRates.length > 0) {
            setRates(tmtRates);
          } else {
            console.error(ratesResponse.message);
            onError('fetchRatesError');
          }
        } catch (error) {
          console.error(error);
          onError('fetchRatesError');
        }

        // Brand mode needs both halves: the brands to list, and the map saying
        // which prices each one reaches. One failing makes the mode unusable,
        // so a single message covers them.
        const [brandsResponse, brandPricesResponse] = await Promise.all([
          fetchWithCreds<BrandProps[]>({
            accessToken,
            path: '/api/brand',
            method: 'GET',
          }),
          fetchWithCreds<Record<string, string[]>>({
            accessToken,
            path: '/api/prices/brands',
            method: 'GET',
          }),
        ]);
        if (
          brandsResponse.success &&
          brandsResponse.data != null &&
          brandPricesResponse.success &&
          brandPricesResponse.data != null
        ) {
          setBrands(
            [...brandsResponse.data].sort((a, b) =>
              a.name.localeCompare(b.name),
            ),
          );
          setBrandPriceIds(brandPricesResponse.data);
        } else {
          console.error(brandsResponse.message ?? brandPricesResponse.message);
          onError('fetchBrandsError');
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  return { allPrices, rates, brands, brandPriceIds, reloadPrices: loadPrices };
}
