import { byListingRank, inStockFirst } from '@/lib/prismaActiveScope';
import { withSale } from '@/lib/saleProducts';
import { getPrice } from '@/pages/api/prices/index.page';
import { SORT_OPTIONS } from '@/pages/lib/constants';
import { displayPriceOf } from '@/pages/lib/priceDisplay';
import { ExtendedProduct, SortOption } from '@/pages/lib/types';
import { sanitizeProductsLocale } from '@/pages/lib/utils';
import { Prisma } from '@prisma/client';

/**
 * The storefront's order for a `sortBy` value. Discount has no database order
 * (see findPageInRankedOrder), so it gets the default here.
 */
export function listingOrderBy(
  sortBy: SortOption | string | undefined,
): Prisma.ProductOrderByWithRelationInput[] {
  switch (sortBy) {
    case SORT_OPTIONS.PRICE_ASC:
      return [inStockFirst, { cachedPrice: 'asc' }];
    case SORT_OPTIONS.PRICE_DESC:
      return [inStockFirst, { cachedPrice: 'desc' }];
    case SORT_OPTIONS.A_Z:
      return [inStockFirst, { name: 'asc' }];
    case SORT_OPTIONS.NEWEST:
      return [inStockFirst, { createdAt: 'desc' }];
    // The admin-picked order first, then everything else in the default
    // order (listing number, then newest), so the "view all" listing
    // continues past the picks instead of ending.
    case SORT_OPTIONS.RECOMMENDED:
      return [
        inStockFirst,
        { recommendedOrder: { sort: 'asc', nulls: 'last' } },
        byListingRank,
        { createdAt: 'desc' },
      ];
    default:
      return [inStockFirst, byListingRank, { createdAt: 'desc' }];
  }
}

/**
 * Turns listed rows into what a product card reads: the shown price appended
 * to the price reference, the sale annotation, and (with a locale) names and
 * descriptions narrowed to it.
 */
export async function presentListedProducts<
  T extends {
    price: string | null;
    tags: string[];
    outOfStockAt: Date | null;
    name: string;
    description: string | null;
  },
>(products: T[], activeLocale: string | undefined): Promise<ExtendedProduct[]> {
  const priced = await Promise.all(
    products.map(async (product) => {
      const productPrice = await getPrice(product.price as string);
      if (productPrice) {
        // eslint-disable-next-line no-param-reassign
        product.price = `${product.price}{${displayPriceOf(productPrice)}}`;
      }
      return product;
    }),
  );
  const withDisplayPrice = await withSale(priced);
  return (activeLocale
    ? sanitizeProductsLocale(withDisplayPrice, activeLocale)
    : withDisplayPrice) as unknown as ExtendedProduct[];
}
