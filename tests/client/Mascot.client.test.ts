// @vitest-environment jsdom

import Mascot from '@/pages/components/mascot/Mascot';
import { isMascotHidden, setMascotHidden } from '@/pages/lib/mascot/choice';
import { act, screen } from '@testing-library/react';
import mockRouter from 'next-router-mock';
import { createDynamicRouteParser } from 'next-router-mock/dynamic-routes';
import { createElement, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const { downloaded, account } = vi.hoisted(() => ({
  downloaded: vi.fn(),
  account: { grade: undefined as string | undefined },
}));

// Stand in for his code: rendering it is what makes the browser fetch it.
vi.mock('next/dynamic', () => ({
  default: () =>
    function Stage() {
      useEffect(() => {
        downloaded();
      }, []);
      return createElement('div', { 'data-testid': 'mascot' });
    },
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({
    user: account.grade ? { grade: account.grade } : undefined,
  }),
}));

let askForLessMotion: (reduce: boolean) => void;
const setReducedMotion = (reduce: boolean) => {
  let matches = reduce;
  const listeners = new Set<() => void>();
  askForLessMotion = (now) => {
    matches = now;
    listeners.forEach((listener) => listener());
  };
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (media: string) =>
      ({
        get matches() {
          return media.includes('reduce') && matches;
        },
        media,
        addListener: (listener: () => void) => listeners.add(listener),
        removeListener: (listener: () => void) => listeners.delete(listener),
        addEventListener: (_: string, listener: () => void) =>
          listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) =>
          listeners.delete(listener),
      }) as unknown as MediaQueryList,
  );
};

const setMemory = (gigabytes: number | undefined) =>
  Object.defineProperty(navigator, 'deviceMemory', {
    value: gigabytes,
    configurable: true,
  });

const idle = () => act(() => vi.advanceTimersByTimeAsync(1500));
const go = (path: string) => act(() => mockRouter.push(path));
const max = () => screen.queryByTestId('mascot');

/** Opens a page and waits until it is idle. */
const open = async (path = '/') => {
  await mockRouter.push(path);
  renderWithProviders(createElement(Mascot));
  await idle();
};

describe('Mascot', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockRouter.useParser(
      createDynamicRouteParser([
        '/category/[slug]',
        '/product-category/[categorySlug]',
        '/product/[slug]',
        '/orders/[id]',
      ]),
    );
    setReducedMotion(false);
    setMemory(8);
    account.grade = 'ADMIN';
    downloaded.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setMascotHidden(false);
    localStorage.clear();
  });

  it.each([
    '/',
    '/category',
    '/category/phones',
    '/product-category/phones',
    '/product',
    '/product/phone-1',
    '/sale',
    '/favorites',
    '/cart',
  ])('is shown on %s', async (path) => {
    await open(path);
    expect(max()).toBeInTheDocument();
  });

  it.each([
    '/cart/checkout',
    '/user/signin',
    '/user',
    '/admin',
    '/admin/orders',
    '/chat',
    '/orders',
    '/orders/1',
  ])('is not shown or downloaded on %s', async (path) => {
    await open(path);
    expect(max()).not.toBeInTheDocument();
    expect(downloaded).not.toHaveBeenCalled();
  });

  it('waits until the page is idle', async () => {
    renderWithProviders(createElement(Mascot));
    expect(max()).not.toBeInTheDocument();
    await idle();
    expect(max()).toBeInTheDocument();
  });

  it('stays from one of his pages to the next, and leaves on others', async () => {
    await open('/');
    const before = max();
    await go('/product/phone-1');
    await go('/cart');
    expect(max()).toBe(before);
    expect(downloaded).toHaveBeenCalledTimes(1);
    await go('/cart/checkout');
    expect(max()).not.toBeInTheDocument();
  });

  it.each(['ADMIN', 'SUPERUSER'])('is shown to %s', async (grade) => {
    account.grade = grade;
    await open();
    expect(max()).toBeInTheDocument();
  });

  it.each(['FREE', undefined])('is not shown to %s yet', async (grade) => {
    account.grade = grade;
    await open();
    expect(max()).not.toBeInTheDocument();
    expect(downloaded).not.toHaveBeenCalled();
  });

  it('follows the choice of the customer at once', async () => {
    await open();
    act(() => setMascotHidden(true));
    expect(max()).not.toBeInTheDocument();
    act(() => setMascotHidden(false));
    expect(max()).toBeInTheDocument();
  });

  it('remembers that he was hidden', async () => {
    setMascotHidden(true);
    await open();
    expect(max()).not.toBeInTheDocument();
    expect(downloaded).not.toHaveBeenCalled();
  });

  it('follows a choice made in another tab', async () => {
    await open();
    localStorage.setItem('mascotHidden', 'true');
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'mascotHidden' }),
      );
    });
    expect(max()).not.toBeInTheDocument();
  });

  it('can be hidden until the next visit when storage is blocked', async () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(blocked);
    await open();
    expect(max()).toBeInTheDocument();
    act(() => setMascotHidden(true));
    expect(max()).not.toBeInTheDocument();
    expect(isMascotHidden()).toBe(true);
    act(() => setMascotHidden(false));
    expect(max()).toBeInTheDocument();
  });

  it('respects less motion, also when it changes', async () => {
    setReducedMotion(true);
    await open();
    expect(max()).not.toBeInTheDocument();
    expect(downloaded).not.toHaveBeenCalled();
    act(() => askForLessMotion(false));
    expect(max()).toBeInTheDocument();
    act(() => askForLessMotion(true));
    expect(max()).not.toBeInTheDocument();
  });

  it('downloads nothing on a cheap phone', async () => {
    setMemory(2);
    await open();
    expect(max()).not.toBeInTheDocument();
    expect(downloaded).not.toHaveBeenCalled();
  });

  it.each([4, undefined])('is shown with a memory of %s', async (memory) => {
    setMemory(memory);
    await open();
    expect(max()).toBeInTheDocument();
  });
});
