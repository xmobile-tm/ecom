// @vitest-environment jsdom

import { STARTING_SETTINGS } from '@/pages/lib/mascot/settings';
import { act, screen } from '@testing-library/react';
import mockRouter from 'next-router-mock';
import { createDynamicRouteParser } from 'next-router-mock/dynamic-routes';
import { createElement, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const { downloaded, given, account } = vi.hoisted(() => ({
  downloaded: vi.fn(),
  /** Gets his settings each time they are a new object, which restarts him. */
  given: vi.fn(),
  account: { grade: undefined as string | undefined },
}));

// Stand in for his code: rendering it is what makes the browser fetch it.
vi.mock('next/dynamic', () => ({
  default: () =>
    function Stage({ settings }: { settings: unknown }) {
      useEffect(() => {
        downloaded();
      }, []);
      useEffect(() => {
        given(settings);
      }, [settings]);
      return createElement('div', { 'data-testid': 'mascot' });
    },
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({
    user: account.grade ? { grade: account.grade } : undefined,
  }),
}));

// Fresh for every test, as a page load is: the settings are requested once.
let Mascot: typeof import('@/pages/components/mascot/Mascot').default;
let useMascotSettings: typeof import('@/pages/lib/mascot/useMascotSettings').useMascotSettings;
let isMascotHidden: typeof import('@/pages/lib/mascot/choice').isMascotHidden;
let setMascotHidden: typeof import('@/pages/lib/mascot/choice').setMascotHidden;

const request = vi.fn<typeof fetch>();
const answer = (body: unknown, status = 200) =>
  request.mockImplementation(async () => Response.json(body, { status }));
/** What the owner saved. */
const save = (master: string, settings: object = {}) =>
  answer({
    success: true,
    message: 'Mascot settings',
    data: { master, settings: { ...STARTING_SETTINGS, ...settings } },
  });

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
  beforeEach(async () => {
    vi.resetModules();
    ({ default: Mascot } = await import('@/pages/components/mascot/Mascot'));
    ({ useMascotSettings } = await import(
      '@/pages/lib/mascot/useMascotSettings'
    ));
    ({ isMascotHidden, setMascotHidden } = await import(
      '@/pages/lib/mascot/choice'
    ));
    vi.useFakeTimers();
    vi.stubGlobal('fetch', request);
    request.mockReset();
    save('staff');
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
    given.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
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
  ])('is not shown, requested or downloaded on %s', async (path) => {
    await open(path);
    expect(request).not.toHaveBeenCalled();
    expect(max()).not.toBeInTheDocument();
    expect(downloaded).not.toHaveBeenCalled();
  });

  it('waits until the page is idle', async () => {
    renderWithProviders(createElement(Mascot));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(request).not.toHaveBeenCalled();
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

  it.each([
    ['off', undefined, false],
    ['off', 'FREE', false],
    ['off', 'ADMIN', false],
    ['off', 'SUPERUSER', false],
    ['staff', undefined, false],
    ['staff', 'FREE', false],
    ['staff', 'ADMIN', true],
    ['staff', 'SUPERUSER', true],
    ['on', undefined, true],
    ['on', 'FREE', true],
    ['on', 'ADMIN', true],
    ['on', 'SUPERUSER', true],
  ])('switched to "%s", for %s: %s', async (master, grade, shown) => {
    save(master);
    account.grade = grade;
    await open();
    expect(max() != null).toBe(shown);
    expect(downloaded).toHaveBeenCalledTimes(shown ? 1 : 0);
  });

  it('asks for the saved settings, never for a stored copy', async () => {
    save('staff', { hop: 0.5 });
    await open();
    expect(request).toHaveBeenCalledWith('/api/mascot-config', {
      cache: 'no-store',
    });
    expect(given).toHaveBeenCalledWith({ ...STARTING_SETTINGS, hop: 0.5 });
  });

  it('asks once and is not restarted, however often he comes back', async () => {
    await open('/');
    await go('/product/phone-1');
    await go('/cart/checkout');
    expect(max()).not.toBeInTheDocument();
    await go('/cart');
    expect(max()).toBeInTheDocument();
    act(() => setMascotHidden(true));
    act(() => setMascotHidden(false));
    expect(max()).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
    const all = given.mock.calls.map(([settings]) => settings);
    expect(all).toHaveLength(3);
    expect(new Set(all).size).toBe(1);
  });

  it('asks again on the next page when the request failed', async () => {
    request.mockRejectedValueOnce(new Error('offline'));
    await open('/');
    expect(max()).not.toBeInTheDocument();
    await go('/product/phone-1');
    await idle();
    expect(max()).toBeInTheDocument();
    await go('/cart');
    expect(request).toHaveBeenCalledTimes(2);
    expect(given).toHaveBeenCalledTimes(1);
  });

  it('shares the request with the other parts of the page', async () => {
    const seen = new Set<unknown>();
    function Other(): null {
      const config = useMascotSettings(true);
      if (config) seen.add(config.settings);
      return null;
    }
    renderWithProviders(
      createElement(
        'div',
        null,
        createElement(Mascot),
        createElement(Other),
        createElement(Other),
      ),
    );
    await idle();
    expect(max()).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
    expect(seen.size).toBe(1);
    expect(seen.has(given.mock.calls[0][0])).toBe(true);
  });

  const data = { master: 'on', settings: STARTING_SETTINGS };
  it.each<[string, () => unknown]>([
    ['there is no network', () => request.mockRejectedValue(new TypeError())],
    ['the server fails', () => answer({ success: true, data }, 500)],
    [
      'the answer is not JSON',
      () => request.mockImplementation(async () => new Response('<html>')),
    ],
    ['the answer is null', () => answer(null)],
    ['it says it failed', () => answer({ success: false, data })],
    ['there is no data', () => answer({ success: true })],
    ['the switch is unknown', () => save('maybe')],
    [
      'there are no settings',
      () => answer({ success: true, data: { master: 'on' } }),
    ],
    [
      'the settings are a list',
      () => answer({ success: true, data: { master: 'on', settings: [1] } }),
    ],
    ['a setting is not a number', () => save('on', { hop: '0.5' })],
  ])('stays away quietly when %s', async (_, prepare) => {
    const complain = vi.spyOn(console, 'error');
    prepare();
    await open();
    await go('/cart');
    expect(max()).not.toBeInTheDocument();
    expect(downloaded).not.toHaveBeenCalled();
    // Once for each page.
    expect(request).toHaveBeenCalledTimes(2);
    expect(complain).not.toHaveBeenCalled();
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
    expect(request).not.toHaveBeenCalled();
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
    expect(request).not.toHaveBeenCalled();
    expect(downloaded).not.toHaveBeenCalled();
    await act(async () => askForLessMotion(false));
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

  it.each([
    [2, 2, true],
    [4, 6, false],
  ])('with a memory of %s and a limit of %s: %s', async (has, min, shown) => {
    setMemory(has);
    save('staff', { minMemory: min });
    await open();
    expect(max() != null).toBe(shown);
    expect(downloaded).toHaveBeenCalledTimes(shown ? 1 : 0);
  });

  it.each([4, undefined])('is shown with a memory of %s', async (memory) => {
    setMemory(memory);
    await open();
    expect(max()).toBeInTheDocument();
  });
});
