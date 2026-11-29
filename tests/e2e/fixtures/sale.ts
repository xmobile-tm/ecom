/**
 * Seeded by {@link ../seed-e2e-sale.ts}; keep in sync with that file.
 */
export const E2E_SALE = {
  categoryId: '88888888-e2e0-4888-b888-888888888801',
  categorySlug: 'e2e-sale-category',
  priceId: '88888888-e2e0-4888-b888-888888888802',
  priceName: 'E2E Sale Price',
  productId: '88888888-e2e0-4888-b888-888888888803',
  productSlug: 'e2e-sale-phone',
  productName: 'E2E Sale Phone',
  regularPrice: '2000',
  salePrice: '1500',
  /** What the two prices above work out to. */
  percent: 25,
} as const;
