// @vitest-environment jsdom

import MobileCartButton from '@/pages/components/MobileCartButton';
import { useCartContext } from '@/pages/lib/CartContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/CartContext', () => ({
  useCartContext: vi.fn(),
}));

vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: vi.fn(),
}));

describe('MobileCartButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(usePlatform).mockReturnValue('mobile');
    vi.mocked(useCartContext).mockReturnValue({
      cartCount: 0,
      setCartCount: vi.fn(),
      refreshCartCount: vi.fn(),
    });
  });

  it('renders a link to /cart with the Cart label on mobile', () => {
    renderWithProviders(createElement(MobileCartButton));

    const link = screen.getByRole('link', { name: 'Cart' });
    expect(link).toHaveAttribute('href', '/cart');
    expect(link).toHaveAttribute('title', 'Cart');
  });

  it('shows the cart count when greater than 0', () => {
    vi.mocked(useCartContext).mockReturnValue({
      cartCount: 3,
      setCartCount: vi.fn(),
      refreshCartCount: vi.fn(),
    });

    renderWithProviders(createElement(MobileCartButton));

    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('hides the badge number when count is 0', () => {
    renderWithProviders(createElement(MobileCartButton));

    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('returns null on web', () => {
    vi.mocked(usePlatform).mockReturnValue('web');

    const { container } = renderWithProviders(createElement(MobileCartButton));

    expect(container.firstChild).toBeNull();
  });
});
