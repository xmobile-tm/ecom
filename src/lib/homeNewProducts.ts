import { categorySiblingOrderBy } from '@/lib/categoryHierarchy';
import dbClient from '@/lib/dbClient';
import { whereActiveCategory } from '@/lib/prismaActiveScope';
import {
  HOME_NEW_PER_CATEGORY,
  HOME_NEW_PRODUCTS,
} from '@/pages/lib/constants';

/** As many categories as the new products row has room for. */
const ROW_CATEGORIES = Math.floor(HOME_NEW_PRODUCTS / HOME_NEW_PER_CATEGORY);

/**
 * The categories home's new products row takes turns between: the top-level
 * categories an admin flagged popular, in their order in the category tree,
 * the same order as the popular categories section. With none flagged, the
 * first top-level ones, so the row never goes back to one category.
 */
export async function getHomeNewProductCategoryIds(): Promise<string[]> {
  const roots = await dbClient.category.findMany({
    where: { ...whereActiveCategory, predecessorId: null },
    orderBy: categorySiblingOrderBy,
    select: { id: true, popular: true },
  });
  const popular = roots.filter((category) => category.popular);
  return (popular.length > 0 ? popular : roots)
    .slice(0, ROW_CATEGORIES)
    .map((category) => category.id);
}
