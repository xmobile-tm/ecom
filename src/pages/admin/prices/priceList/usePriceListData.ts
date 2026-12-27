import { useFetchWithCreds } from '@/pages/lib/fetch';
import { BrandProps } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import type { PriceListRate } from '@/pages/admin/prices/priceList/lib';
import { Prices } from '@prisma/client';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface PriceListData {
  allPrices: Prices[];
  rates: PriceListRate[];
  brands: BrandProps[];
  /** brandId -> ids of the prices that brand's products reference. */
  brandPriceIds: Record<string, string[]>;
  /** True while loading or reloading after a version change. */
  loading?: boolean;
  /** True when the latest load failed to fetch prices or rates. */
  failed: boolean;
  /** Retries loading prices, rates, and brands. */
  retry: () => void;
  /** Fetches only the prices again, e.g. after a bulk upload saved some. */
  reloadPrices: () => Promise<void>;
}

const UNLOADED = Symbol('unloaded');

interface FailedAttempt {
  accessToken: string;
  version: number | undefined;
  attempt: number;
}

/**
 * What a price-list download needs: every price, the TMT rates the sheet prices
 * rows against, and the brands with the prices each one reaches. Shared by the
 * price-list page and the bulk upload page's Prices tab. `onError` gets an i18n
 * key per failing part, so one broken request does not hide the rest.
 */
export function usePriceListData(
  onError: (messageKey: string) => void,
  version?: number,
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
  const [fetching, setFetching] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadedVersion, setLoadedVersion] = useState<
    number | undefined | typeof UNLOADED
  >(UNLOADED);
  const [failedAttempt, setFailedAttempt] = useState<FailedAttempt | null>(
    null,
  );

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const fetchWithCredsRef = useRef(fetchWithCreds);
  fetchWithCredsRef.current = fetchWithCreds;

  const loadPrices = useCallback(
    async (isCancelled?: () => boolean): Promise<boolean> => {
      if (!accessToken) return false;
      try {
        const pricesResponse = await fetchWithCredsRef.current<Prices[]>({
          accessToken,
          path: '/api/prices',
          method: 'GET',
        });
        if (isCancelled?.()) return false;
        if (pricesResponse.success && pricesResponse.data != null) {
          setAllPrices(pricesResponse.data);
          return true;
        }
        console.error(pricesResponse.message);
        onErrorRef.current('fetchPricesError');
        return false;
      } catch (error) {
        if (isCancelled?.()) return false;
        console.error(error);
        onErrorRef.current('fetchPricesError');
        return false;
      }
    },
    [accessToken],
  );

  const reloadPrices = useCallback(async () => {
    await loadPrices();
  }, [loadPrices]);

  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!accessToken) return undefined;

    let cancelled = false;
    const isCancelled = () => cancelled;
    setFetching(true);

    (async () => {
      try {
        const pricesOk = await loadPrices(isCancelled);
        if (cancelled) return;

        // The sheet prices its rows by formula against these rates, so the
        // download stays blocked until they load. Its own try keeps a network
        // failure here from taking the brand data down with it.
        let ratesOk = false;
        try {
          const ratesResponse = await fetchWithCredsRef.current<
            (PriceListRate & { currency: string })[]
          >({
            accessToken,
            path: '/api/prices/rate',
            method: 'GET',
          });
          if (cancelled) return;
          const tmtRates =
            ratesResponse.success && ratesResponse.data != null
              ? ratesResponse.data.filter(
                  (rate) => String(rate.currency) === 'TMT',
                )
              : [];
          if (tmtRates.length > 0) {
            setRates(tmtRates);
            ratesOk = true;
          } else {
            console.error(ratesResponse.message);
            onErrorRef.current('fetchRatesError');
          }
        } catch (error) {
          if (cancelled) return;
          console.error(error);
          onErrorRef.current('fetchRatesError');
        }

        // Brand mode needs both halves: the brands to list, and the map saying
        // which prices each one reaches. One failing makes the mode unusable,
        // so a single message covers them.
        try {
          const [brandsResponse, brandPricesResponse] = await Promise.all([
            fetchWithCredsRef.current<BrandProps[]>({
              accessToken,
              path: '/api/brand',
              method: 'GET',
            }),
            fetchWithCredsRef.current<Record<string, string[]>>({
              accessToken,
              path: '/api/prices/brands',
              method: 'GET',
            }),
          ]);
          if (cancelled) return;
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
            console.error(
              brandsResponse.message ?? brandPricesResponse.message,
            );
            onErrorRef.current('fetchBrandsError');
          }
        } catch (error) {
          if (cancelled) return;
          console.error(error);
          onErrorRef.current('fetchBrandsError');
        }

        if (!cancelled) {
          if (pricesOk && ratesOk) {
            setLoadedVersion(version);
            setFailedAttempt(null);
          } else {
            setFailedAttempt({ accessToken, version, attempt });
          }
        }
      } finally {
        if (!cancelled) {
          setFetching(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [accessToken, version, attempt, loadPrices]);

  const failed =
    !fetching &&
    Boolean(accessToken) &&
    failedAttempt != null &&
    failedAttempt.accessToken === accessToken &&
    failedAttempt.version === version &&
    failedAttempt.attempt === attempt;

  const loading =
    fetching || (Boolean(accessToken) && !failed && loadedVersion !== version);

  return {
    allPrices,
    rates,
    brands,
    brandPriceIds,
    loading,
    failed,
    retry,
    reloadPrices,
  };
}
