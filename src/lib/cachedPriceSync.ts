import dbClient from '@/lib/dbClient';
import { squareBracketRegex } from '@/pages/lib/constants';
import { baseCachedPriceFrom, cachedPriceFrom } from '@/pages/lib/priceDisplay';
import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Refreshes the denormalized cachedPrice on every product whose base price
 * points at one of the matching Prices rows (raw id or [id] format), in a
 * single pass over the table instead of one non-indexable LIKE scan per price.
 * The rows are re-read here because a row's stored sale price and stock state
 * both decide what is shown.
 *
 * Server only.
 */
export async function syncCachedPrices(where: Prisma.PricesWhereInput) {
  const rows = await dbClient.prices.findMany({
    where,
    select: {
      id: true,
      priceInTmt: true,
      displayPriceTmt: true,
      salePriceTmt: true,
      outOfStockAt: true,
    },
  });
  const shown = rows.flatMap((row) => {
    const value = cachedPriceFrom(row);
    return value == null ? [] : [{ id: row.id, value }];
  });
  if (shown.length === 0) return;

  const values = Prisma.join(
    shown.map(
      ({ id, value }) => Prisma.sql`(${id}::text, ${value}::double precision)`,
    ),
  );
  // pid is a uuid (no % or _), so it needs no LIKE escaping; [ ] are literal in
  // Postgres LIKE, matching the "[id]" base-price format.
  await dbClient.$executeRaw`
    UPDATE "Product" AS p
    SET "cachedPrice" = v.shown
    FROM (VALUES ${values}) AS v(pid, shown)
    WHERE p."deletedAt" IS NULL
      AND (p."price" = v.pid OR p."price" LIKE '%[' || v.pid || ']%')
  `;
}

/**
 * The active products whose main price is unusable: none picked, junk, or
 * pointing at a row that is gone or holds no amount. Each comes with what
 * shoppers pay instead: its cheapest priced variant (in-stock ones first), or
 * null when no variant has a price.
 *
 * Server only.
 */
export async function productsWithoutMainPrice(
  db: Pick<PrismaClient, 'product' | 'prices'> = dbClient,
) {
  const products = await db.product.findMany({
    where: { deletedAt: null },
    select: { id: true, price: true, tags: true, cachedPrice: true },
  });
  const rows = await db.prices.findMany({
    select: {
      id: true,
      priceInTmt: true,
      displayPriceTmt: true,
      salePriceTmt: true,
      outOfStockAt: true,
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const rowOf = (value: string) =>
    byId.get(value.match(squareBracketRegex)?.[1] ?? value);

  return products.flatMap(({ id, price, tags, cachedPrice }) => {
    const main = baseCachedPriceFrom(price, price ? rowOf(price) : null);
    if (main != null && main > 0) return [];

    const variants = tags.flatMap((tag) => {
      const priceId = tag.match(squareBracketRegex)?.[1];
      const row = priceId == null ? undefined : byId.get(priceId);
      const shown = cachedPriceFrom(row);
      return row == null || shown == null || shown <= 0
        ? []
        : [{ shown, inStock: row.outOfStockAt == null }];
    });
    const inStock = variants.filter((variant) => variant.inStock);
    const pool = inStock.length > 0 ? inStock : variants;
    const fallback =
      pool.length > 0 ? Math.min(...pool.map(({ shown }) => shown)) : null;
    return [{ id, cachedPrice, fallback }];
  });
}

/**
 * Keeps cachedPrice on those products equal to their cheapest priced variant,
 * so shoppers still find them. Run after any write to prices or to a product's
 * price or variants.
 *
 * Server only.
 */
export async function syncFallbackPrices(
  db: Pick<PrismaClient, 'product' | 'prices'> = dbClient,
) {
  const stale = (await productsWithoutMainPrice(db)).filter(
    ({ cachedPrice, fallback }) => cachedPrice !== fallback,
  );
  await Promise.all(
    stale.map(({ id, fallback }) =>
      db.product.updateMany({
        where: { id },
        data: { cachedPrice: fallback },
      }),
    ),
  );
}
