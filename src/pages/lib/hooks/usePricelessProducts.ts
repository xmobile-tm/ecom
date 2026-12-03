import { fetchProducts, fetchProductsCount } from '@/pages/lib/apis';
import { HOME_PRICELESS_PRODUCTS } from '@/pages/lib/constants';
import { ExtendedProduct } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { UserRole } from '@prisma/client';
import { useEffect, useRef, useState } from 'react';

export interface PricelessProducts {
  products: ExtendedProduct[];
  /** Every in-stock product without a price, not just the ones listed. */
  total: number;
}

/**
 * For ADMIN and SUPERUSER only: the in-stock products still missing a price (which the
 * storefront hides), so home can list them for fixing. Null for everyone else
 * and until loaded. Loaded on the client because home's server render is the
 * same for every visitor.
 */
export function usePricelessProducts(
  locale: string | undefined,
): PricelessProducts | null {
  const { user, accessToken } = useUserContext();
  const isStaff =
    user?.grade === UserRole.ADMIN || user?.grade === UserRole.SUPERUSER;
  const hasToken = accessToken != null;
  // Through a ref so a silent token refresh doesn't trigger a refetch.
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  const [result, setResult] = useState<PricelessProducts | null>(null);

  useEffect(() => {
    if (!isStaff || !hasToken) {
      setResult(null);
      return undefined;
    }
    let active = true;
    const staffToken = tokenRef.current;
    Promise.all([
      fetchProducts({
        priceless: true,
        inStock: true,
        staffToken,
        locale,
        limit: HOME_PRICELESS_PRODUCTS,
      }),
      fetchProductsCount({ priceless: true, inStock: true, staffToken }),
    ])
      .then(([products, total]) => {
        if (active) setResult({ products, total });
      })
      .catch((error) => {
        // Best-effort admin aid: home works the same without it.
        console.error('Failed to load products without a price:', error);
      });
    return () => {
      active = false;
    };
  }, [isStaff, hasToken, locale]);

  return result;
}
