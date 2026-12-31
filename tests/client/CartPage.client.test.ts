// @vitest-environment jsdom

import CartPage from '@/pages/cart/index.page';
import { screen } from '@testing-library/react';
import { createElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({ user: undefined as never, isLoading: false }),
}));

vi.mock('@/pages/lib/CartContext', () => ({
  useCartContext: () => ({ setCartCount: vi.fn() }),
}));

vi.mock('@/pages/lib/fetch', () => ({
  useFetchWithCreds: () => vi.fn(),
  fetchWithoutCreds: async () => ({ success: true, data: [] as never[] }),
}));

vi.mock('@/pages/lib/apis', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/apis')>()),
  fetchColors: async (): Promise<never[]> => [],
}));

vi.mock('@/pages/components/Layout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));

describe('CartPage', () => {
  it('keeps the mascot away from the button of an empty cart', async () => {
    renderWithProviders(createElement(CartPage));

    expect(
      await screen.findByRole('link', { name: 'Continue shopping' }),
    ).toHaveAttribute('data-mascot-avoid');
  });
});
