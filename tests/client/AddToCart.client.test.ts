// @vitest-environment jsdom

import AddToCart from '@/pages/components/AddToCart';
import { fetchWithoutCreds } from '@/pages/lib/fetch';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { fireEvent } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({ user: undefined as unknown, accessToken: '' }),
}));

vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: vi.fn(() => 'web'),
}));

vi.mock('@/pages/lib/CartContext', () => ({
  useCartContext: () => ({ setCartCount: vi.fn() }),
}));

vi.mock('@/pages/lib/fetch', () => ({
  fetchWithoutCreds: vi.fn(),
  useFetchWithCreds: () => vi.fn(),
}));

// Run the debounced PUT straight away so each change can be asserted on.
vi.mock('@/pages/product/utils', () => ({
  debounce:
    (fn: (...args: unknown[]) => void) =>
    (...args: unknown[]) =>
      fn(...args),
}));

function renderCartLine(quantity: number) {
  const setTotalPrice = vi.fn();
  const { container } = renderWithProviders(
    createElement(AddToCart, {
      cartAction: 'delete',
      cartItemId: 'c1',
      productId: 'p1',
      price: '10',
      quantity,
      setTotalPrice,
    }),
  );
  const input = container.querySelector(
    'input[name="quantity"]',
  ) as HTMLInputElement;
  return { input, setTotalPrice };
}

const putBodies = () =>
  vi
    .mocked(fetchWithoutCreds)
    .mock.calls.filter(([, method]) => method === 'PUT')
    .map(([, , body]) => body);

describe('AddToCart quantity input', () => {
  beforeEach(() => {
    vi.mocked(fetchWithoutCreds).mockReset();
    vi.mocked(fetchWithoutCreds).mockResolvedValue({ success: true });
  });

  it('restores the previous quantity when the field is left blank', () => {
    const { input } = renderCartLine(4);

    fireEvent.change(input, { target: { value: '' } });
    expect(input.value).toBe('');
    fireEvent.blur(input);

    expect(input.value).toBe('4');
    expect(putBodies()).toEqual([]);
  });

  it('ignores input that is not a whole number', () => {
    const { input } = renderCartLine(2);

    ['1.5', '2-3', '-1', '1,000'].forEach((value) => {
      fireEvent.change(input, { target: { value } });
      expect(input.value).toBe('2');
    });
    expect(putBodies()).toEqual([]);
  });

  it('caps the quantity at 999', () => {
    const { input } = renderCartLine(1);

    fireEvent.change(input, { target: { value: '5000' } });

    expect(input.value).toBe('999');
    expect(putBodies()).toEqual([{ id: 'c1', quantity: 999 }]);
  });
});

describe('AddToCart without a price', () => {
  it('adds nothing while the price is still null', () => {
    vi.mocked(fetchWithoutCreds).mockReset();
    const { getByRole } = renderWithProviders(
      createElement(AddToCart, {
        cartAction: 'add',
        productId: 'p1',
        price: null as unknown as string,
        setTotalPrice: vi.fn(),
      }),
    );

    fireEvent.click(getByRole('button'));

    expect(fetchWithoutCreds).not.toHaveBeenCalled();
  });
});

describe('AddToCart markers for the mascot', () => {
  const render = (cartAction: 'add' | 'delete' | 'detail') =>
    renderWithProviders(
      createElement(AddToCart, {
        cartAction,
        cartItemId: 'c1',
        productId: 'p1',
        price: '10',
        setTotalPrice: vi.fn(),
      }),
    ).container;

  beforeEach(() => {
    vi.mocked(usePlatform).mockReturnValue('mobile');
  });

  it.each(['add', 'delete', 'detail'] as const)(
    'marks every button of "%s"',
    (cartAction) => {
      const buttons = [...render(cartAction).querySelectorAll('button')];

      expect(buttons.length).toBeGreaterThan(0);
      buttons.forEach((button) =>
        expect(button.closest('[data-mascot-avoid]')).not.toBeNull(),
      );
    },
  );

  it('is a floor only as the fixed buy bar on a phone', () => {
    expect(
      render('detail').querySelector('[data-mascot-floor]')?.className,
    ).toContain('fixed bottom-0');
    expect(render('delete').querySelector('[data-mascot-floor]')).toBeNull();

    vi.mocked(usePlatform).mockReturnValue('web');
    expect(render('detail').querySelector('[data-mascot-floor]')).toBeNull();
  });
});
