/**
 * The endless feed's own catalog (issue #533), seeded by its spec in
 * {@link ../seed-e2e-feed.ts}: a root with two leaves, so the feed under one
 * leaf has a sibling to walk out to.
 */
export const E2E_FEED = {
  rootUuid: '66666666-e2e0-4666-b666-666666666666',
  rootSlug: 'e2e-feed-root',
  alphaUuid: '77777777-e2e0-4777-b777-777777777777',
  alphaSlug: 'e2e-feed-alpha',
  /** More than one feed page (20), so the feed pages within the sibling. */
  alphaCount: 23,
  betaUuid: '88888888-e2e0-4888-b888-888888888888',
  betaSlug: 'e2e-feed-beta',
  betaCount: 3,
  /** In Beta, out of stock: listed there, never in the feed. */
  soldOutSlug: 'e2e-feed-beta-sold-out',
  priceUuid: '99999999-e2e0-4999-b999-999999999999',
  alphaProductSlug: (i: number) => `e2e-feed-alpha-${i}`,
  betaProductSlug: (i: number) => `e2e-feed-beta-${i}`,
} as const;
