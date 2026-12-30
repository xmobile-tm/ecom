// @vitest-environment jsdom

import HomePromoTile from '@/pages/components/HomePromoTile';
import type { ExtendedProduct } from '@/pages/lib/types';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/ProductContext', () => ({
  useProductContext: () => ({ setSelectedProduct: vi.fn() }),
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({ accessToken: '' }),
}));

vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: () => vi.fn() }));

vi.mock('@/pages/product/utils', () => ({
  computeProductPrice: async ({ product }: { product: ExtendedProduct }) =>
    product,
}));

describe('HomePromoTile', () => {
  it('marks the tile and only the text of its price for the mascot', async () => {
    const product = {
      id: 'prod-1',
      slug: 'test-product',
      name: '{"en":"Test Product"}',
      price: '350',
      imgUrls: [],
    } as unknown as ExtendedProduct;
    const { container } = renderWithProviders(
      createElement(HomePromoTile, { product, tone: 'red' }),
    );

    expect(container.firstElementChild).toHaveAttribute('data-mascot-surface');
    const price = await screen.findByText('350');
    expect(price.tagName).toBe('SPAN');
    expect(price).toHaveAttribute('data-mascot-avoid');
  });
});
