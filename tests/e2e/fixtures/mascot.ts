/**
 * A category with just enough cards for Max to have rows to stand on: other
 * specs, running at the same time, meet its products in their feeds. Seeded by
 * his spec in {@link ../seed-e2e-mascot.ts}; keep in sync with that file.
 */
export const E2E_MASCOT = {
  categoryId: 'aaaaaaaa-e2e0-4aaa-baaa-aaaaaaaaaa01',
  categorySlug: 'e2e-mascot-category',
  priceId: 'aaaaaaaa-e2e0-4aaa-baaa-aaaaaaaaaa02',
  /** Newest first on the page, so product 1 is the first card. */
  productCount: 4,
  productSlug: (i: number) => `e2e-mascot-phone-${i}`,
  productName: (i: number) => `E2E Mascot Phone ${i}`,
} as const;
