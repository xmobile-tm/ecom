// @vitest-environment jsdom

import CheckoutSummary from '@/pages/cart/components/CheckoutSummary';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: vi.fn(),
}));

describe('CheckoutSummary markers for the mascot', () => {
  it.each([
    ['mobile', 1],
    ['web', 0],
  ] as const)(
    'on %s has %i floor(s) and a marked button',
    (platform, floors) => {
      vi.mocked(usePlatform).mockReturnValue(platform);
      const { container } = renderWithProviders(
        createElement(CheckoutSummary, {
          totalPrice: 10,
          onCheckoutClick: vi.fn(),
        }),
      );

      expect(container.querySelectorAll('[data-mascot-floor]')).toHaveLength(
        floors,
      );
      expect(screen.getByRole('button')).toHaveAttribute('data-mascot-avoid');
    },
  );
});
