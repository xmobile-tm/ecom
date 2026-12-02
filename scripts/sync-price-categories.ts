/**
 * Moves every price into the category of the product that owns it.
 *
 * Until saving a product with a new category started moving its prices along
 * (see `movePricesToProductCategory` in src/lib/productPriceLinks.ts), a moved
 * product left its prices behind in the old category. This finds the prices
 * whose `Prices.categoryId` differs from their owning product's
 * `Product.categoryId` and moves them.
 *
 * Only owned prices are touched (`Prices.productId`); prices no product owns
 * keep the category an admin gave them. Deleted products are skipped.
 *
 *   yarn sync:price-categories-dev            # preview, writes nothing
 *   yarn sync:price-categories-dev --apply    # commit
 *   yarn sync:price-categories-prod --apply   # against .env
 */
import { PrismaClient } from '@prisma/client';

export interface OwnedPriceRow {
  id: string;
  name: string;
  categoryId: string | null;
  product: { id: string; categoryId: string; deletedAt: Date | null } | null;
}

export interface PriceMove {
  id: string;
  name: string;
  productId: string;
  from: string | null;
  to: string;
}

/** The prices whose category differs from their active owner's. */
export function planPriceCategoryMoves(rows: OwnedPriceRow[]): PriceMove[] {
  const moves: PriceMove[] = [];
  rows.forEach(({ id, name, categoryId, product }) => {
    if (product == null || product.deletedAt != null) return;
    if (categoryId === product.categoryId) return;
    moves.push({
      id,
      name,
      productId: product.id,
      from: categoryId,
      to: product.categoryId,
    });
  });
  return moves;
}

// Category/product names are stored as localized JSON blobs; fall back to the
// raw value when they are plain strings.
const bareName = (name: string): string => {
  try {
    const parsed = JSON.parse(name);
    return (
      parsed.en || parsed.tk || parsed.ru || parsed.ch || parsed.tr || name
    );
  } catch {
    return name;
  }
};

async function main() {
  const apply = process.argv.includes('--apply');
  const dbClient = new PrismaClient();

  try {
    console.log('--- Sync: Prices.categoryId from the owning product ---\n');

    const [rows, categories] = await Promise.all([
      dbClient.prices.findMany({
        where: { productId: { not: null } },
        select: {
          id: true,
          name: true,
          categoryId: true,
          product: {
            select: { id: true, categoryId: true, deletedAt: true },
          },
        },
      }),
      dbClient.category.findMany({ select: { id: true, name: true } }),
    ]);

    const categoryNames = new Map(
      categories.map((c) => [c.id, bareName(c.name)]),
    );
    const nameOf = (id: string | null) =>
      id == null
        ? '(no category)'
        : categoryNames.get(id) ?? `<unknown ${id}>`;

    const moves = planPriceCategoryMoves(rows);

    console.log(`  ${rows.length} owned prices`);
    console.log(
      `  ->  ${moves.length} in a different category than their product`,
    );

    moves.forEach(({ id, name, from, to }) => {
      console.log(
        `    ${id}  "${bareName(name)}"  ${nameOf(from)}  ->  ${nameOf(to)}`,
      );
    });

    if (!apply) {
      console.log(
        '\n  DRY RUN — nothing written. Re-run with --apply to commit.',
      );
      return;
    }

    if (moves.length === 0) {
      console.log('\n  ✅ Nothing to move.');
      return;
    }

    // Guarded on the owner and the category read above, so a price an admin
    // moved or reassigned while this ran is left as they set it.
    const results = await dbClient.$transaction(
      moves.map(({ id, productId, from, to }) =>
        dbClient.prices.updateMany({
          where: { id, productId, categoryId: from },
          data: { categoryId: to },
        }),
      ),
    );

    const updated = results.reduce((sum, r) => sum + r.count, 0);
    console.log(`\n  ✅ Moved ${updated} prices.`);
    if (updated !== moves.length) {
      console.log(
        `  ⚠️  Expected ${moves.length}; ${moves.length - updated} changed mid-run. Re-run to see the current state.`,
      );
    }
  } catch (error) {
    console.error('\n  ❌ Sync failed:', error);
    process.exitCode = 1;
  } finally {
    await dbClient.$disconnect();
  }
}

// Guarded so tests can import planPriceCategoryMoves without opening a DB
// connection or running the sync.
if (typeof require !== 'undefined' && require.main === module) {
  main();
}
