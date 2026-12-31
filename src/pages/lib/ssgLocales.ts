import type { GetStaticPathsContext } from 'next';

/** Fallback if `context.locales` is empty (keep in sync with `next.config` `i18n.locales`). */
export const STATIC_PATH_LOCALES = ['en', 'ru', 'tk', 'ch', 'tr'] as const;

/**
 * Only the top-viewed products are built during `next build` to keep CI fast;
 * the rest are generated after a deploy by `scripts/systemd/warm-pages.mjs`,
 * or on first visit.
 */
export const PRERENDERED_PRODUCTS = 50;

/**
 * One `{ params: { slug }, locale }` per slug × locale so SSG runs for every locale at build time.
 */
export function expandDynamicPathsForAllLocales(
  context: GetStaticPathsContext,
  slugs: string[],
): { params: { slug: string }; locale: string }[] {
  const locales =
    context.locales && context.locales.length > 0
      ? context.locales
      : [...STATIC_PATH_LOCALES];
  return slugs.flatMap((slug) =>
    locales.map((locale) => ({ params: { slug }, locale })),
  );
}
