import { readdirSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_LOAD_MS, PAGE_TYPES } from '@/lib/analytics/loadTimes';
import {
  APP_START_STORAGE_KEY,
  appStartMs,
  createPageLoad,
  pageTypeOf,
  ROUTE_PAGE_TYPES,
  siteOf,
  takeAppStartedAt,
  toLoadMs,
} from '@/lib/analytics/pageLoad';

const PAGES_DIR = path.resolve(__dirname, '../../../../src/pages');
const TIME_ORIGIN = 1_800_000_000_000;

/** Route patterns of every page in src/pages, as Next names them. */
function pageRoutes(dir = PAGES_DIR): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return pageRoutes(full);
    if (!entry.name.endsWith('.page.tsx')) return [];
    const route = `/${path
      .relative(PAGES_DIR, full)
      .split(path.sep)
      .join('/')
      .replace(/\.page\.tsx$/, '')}`;
    return [route.replace(/\/index$/, '') || '/'];
  });
}

function stubPerformance(overrides: Record<string, unknown> = {}) {
  vi.stubGlobal('performance', {
    timeOrigin: TIME_ORIGIN,
    getEntriesByType: () => [{ responseStart: 320.4 }],
    ...overrides,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('pageTypeOf', () => {
  const storefront = pageRoutes().filter(
    (route) =>
      !route.startsWith('/admin') && !['/_app', '/_document'].includes(route),
  );

  it('finds the pages', () => {
    expect(storefront).toEqual(
      expect.arrayContaining(['/', '/product/[slug]', '/cart/checkout']),
    );
  });

  it.each(storefront)('has an explicit type for %s', (route) => {
    expect(Object.keys(ROUTE_PAGE_TYPES)).toContain(route);
    expect(PAGE_TYPES).toContain(pageTypeOf(route));
  });

  it('lists no page that no longer exists', () => {
    expect(
      Object.keys(ROUTE_PAGE_TYPES).filter((r) => !storefront.includes(r)),
    ).toEqual([]);
  });

  it.each([
    ['/', 'home'],
    ['/category/[slug]', 'category'],
    ['/product-category/[categorySlug]', 'category'],
    ['/product', 'category'],
    ['/product/[slug]', 'product'],
    ['/sale', 'sale'],
    ['/cart', 'cart'],
    ['/cart/checkout', 'checkout'],
    ['/orders/[id]', 'orders'],
    ['/user/signin', 'account'],
    ['/chat', 'chat'],
    ['/404', 'other'],
  ])('maps %s to %s', (route, type) => {
    expect(pageTypeOf(route)).toBe(type);
  });

  it.each([['/product/iphone-15'], ['constructor'], [''], [undefined]])(
    'maps the unknown route %s to other',
    (route) => {
      expect(pageTypeOf(route)).toBe('other');
    },
  );
});

describe('siteOf', () => {
  it.each([
    ['xmobiletm.com', 'relay'],
    ['www.xmobiletm.com', 'relay'],
    ['WWW.XMobileTM.com', 'relay'],
    ['xmobile.com.tm', 'main'],
    ['www.xmobile.com.tm', 'main'],
    ['staging.xmobiletm.com', 'main'],
    ['notxmobiletm.com', 'main'],
    ['localhost', 'main'],
  ])('%s is %s', (host, site) => {
    expect(siteOf(host)).toBe(site);
  });
});

describe('toLoadMs', () => {
  it.each([
    [0, 0],
    [812.5, 813],
    [812.4, 812],
    [MAX_LOAD_MS, MAX_LOAD_MS],
    [MAX_LOAD_MS + 1, MAX_LOAD_MS],
    [Infinity, MAX_LOAD_MS],
    [-1, undefined],
    [-0.2, undefined],
    [NaN, undefined],
    ['812', undefined],
    [null, undefined],
    [undefined, undefined],
  ])('%s becomes %s', (value, expected) => {
    expect(toLoadMs(value)).toBe(expected);
  });
});

describe('appStartMs', () => {
  beforeEach(() => stubPerformance());

  it('runs from the start of the process to first content', () => {
    expect(appStartMs(TIME_ORIGIN - 1_500, 800)).toBe(2_300);
  });

  it.each([
    ['not an app', undefined],
    ['a clock that ran backwards', TIME_ORIGIN + 5_000],
    ['exactly 0', TIME_ORIGIN + 800],
    ['a process started in the background', TIME_ORIGIN - MAX_LOAD_MS],
  ])('is dropped for %s', (_label, startedAt) => {
    expect(appStartMs(startedAt, 800)).toBeUndefined();
  });

  it('keeps the longest value we store', () => {
    expect(appStartMs(TIME_ORIGIN - MAX_LOAD_MS + 800, 800)).toBe(MAX_LOAD_MS);
  });

  it('uses navigationStart where timeOrigin is missing', () => {
    stubPerformance({
      timeOrigin: undefined,
      timing: { navigationStart: TIME_ORIGIN },
    });
    expect(appStartMs(TIME_ORIGIN - 1_500, 800)).toBe(2_300);
  });

  it('is dropped without any time origin', () => {
    stubPerformance({ timeOrigin: undefined });
    expect(appStartMs(TIME_ORIGIN - 1_500, 800)).toBeUndefined();
    vi.stubGlobal('performance', undefined);
    expect(appStartMs(TIME_ORIGIN - 1_500, 800)).toBeUndefined();
  });
});

describe('takeAppStartedAt', () => {
  function stubWindow(startedAt: unknown, storage?: unknown) {
    const items = new Map<string, string>();
    const win = {
      __XMOBILE_APP_STARTED_AT__: startedAt,
      sessionStorage: storage ?? {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => items.set(key, value),
      },
    };
    vi.stubGlobal('window', win);
    return { win, items };
  }

  it('hands out each app start once', () => {
    const { win, items } = stubWindow(TIME_ORIGIN);
    expect(takeAppStartedAt()).toBe(TIME_ORIGIN);
    expect(items.get(APP_START_STORAGE_KEY)).toBe(String(TIME_ORIGIN));
    expect(takeAppStartedAt()).toBeUndefined();
    // eslint-disable-next-line no-underscore-dangle
    win.__XMOBILE_APP_STARTED_AT__ = TIME_ORIGIN + 60_000;
    expect(takeAppStartedAt()).toBe(TIME_ORIGIN + 60_000);
  });

  it.each([[undefined], [null], ['1800000000000'], [NaN], [Infinity], [{}]])(
    'ignores %s',
    (value) => {
      stubWindow(value);
      expect(takeAppStartedAt()).toBeUndefined();
    },
  );

  it('still works with storage blocked', () => {
    stubWindow(TIME_ORIGIN, {
      getItem: () => {
        throw new Error('blocked');
      },
    });
    expect(takeAppStartedAt()).toBe(TIME_ORIGIN);
  });
});

describe('createPageLoad', () => {
  const context = {
    page: 'product',
    site: 'main',
    device: 'mobile',
  } as const;

  beforeEach(() => stubPerformance());

  it('finishes once FCP and LCP are known, dated by the first content', () => {
    vi.useFakeTimers({ now: 5_000, toFake: ['Date'] });
    const onDone = vi.fn();
    const load = createPageLoad(context, onDone);
    load.report({ name: 'FCP', value: 800.6 });
    vi.setSystemTime(65_000);
    expect(onDone).not.toHaveBeenCalled();
    load.report({ name: 'LCP', value: 1_900.2 });
    expect(onDone.mock.calls).toEqual([
      [{ ...context, fcp: 801, ttfb: 320, lcp: 1_900 }, 5_000],
    ]);
  });

  it('waits for FCP when LCP is reported first', () => {
    const onDone = vi.fn();
    const load = createPageLoad(context, onDone);
    load.report({ name: 'LCP', value: 900 });
    expect(onDone).not.toHaveBeenCalled();
    load.report({ name: 'FCP', value: 800 });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone.mock.calls[0][0]).toMatchObject({ fcp: 800, lcp: 900 });
  });

  it('ends without LCP, once, and ignores what comes later', () => {
    const onDone = vi.fn();
    const load = createPageLoad(context, onDone);
    load.report({ name: 'FCP', value: 800 });
    load.end();
    load.report({ name: 'LCP', value: 9_000 });
    load.end();
    expect(onDone.mock.calls.map(([props]) => props)).toEqual([
      { ...context, fcp: 800, ttfb: 320 },
    ]);
  });

  it('reports nothing without FCP, even if it comes after the end', () => {
    const onDone = vi.fn();
    const load = createPageLoad(context, onDone);
    load.report({ name: 'LCP', value: 900 });
    load.end();
    load.report({ name: 'FCP', value: 800 });
    expect(onDone).not.toHaveBeenCalled();
  });

  it('ignores other metrics, bad values and back/forward-cache restores', () => {
    const onDone = vi.fn();
    const load = createPageLoad(context, onDone);
    load.report({ name: 'FCP', value: -1 });
    load.report({ name: 'FCP', value: NaN });
    load.report({
      name: 'FCP',
      value: 5,
      navigationType: 'back-forward-cache',
    });
    load.report({ name: 'LCP', value: 900 });
    ['CLS', 'FID', 'INP', 'TTFB'].forEach((name) =>
      load.report({ name, value: 7 }),
    );
    expect(onDone).not.toHaveBeenCalled();
    load.report({ name: 'FCP', value: 800, navigationType: 'back-forward' });
    expect(onDone.mock.calls[0][0]).toEqual({
      ...context,
      fcp: 800,
      ttfb: 320,
      lcp: 900,
    });
  });

  it.each([
    [
      'no navigation entry',
      { getEntriesByType: (): unknown[] => [] },
      undefined,
    ],
    [
      'a response time the browser hides',
      { getEntriesByType: () => [{ responseStart: 0 }] },
      undefined,
    ],
    ['no getEntriesByType', { getEntriesByType: undefined }, undefined],
    [
      'a prerendered page opened after its response',
      {
        getEntriesByType: () => [{ responseStart: 300, activationStart: 4000 }],
      },
      0,
    ],
    [
      'a prerendered page opened before its response',
      {
        getEntriesByType: () => [{ responseStart: 300, activationStart: 100 }],
      },
      200,
    ],
  ])('ttfb with %s', (_label, overrides, expected) => {
    stubPerformance(overrides);
    const onDone = vi.fn();
    const load = createPageLoad(context, onDone);
    load.report({ name: 'FCP', value: 800 });
    load.end();
    expect(onDone.mock.calls[0][0].ttfb).toBe(expected);
    expect('ttfb' in onDone.mock.calls[0][0]).toBe(expected !== undefined);
  });

  describe('hidden before the app started', () => {
    const run = (
      visibility: Array<{ name: string; startTime: number }>,
      navigation: Record<string, number> = { responseStart: 320 },
    ) => {
      stubPerformance({
        getEntriesByType: (type: string) =>
          type === 'visibility-state' ? visibility : [navigation],
      });
      const onDone = vi.fn();
      const load = createPageLoad(context, onDone);
      load.report({ name: 'FCP', value: 60_000 });
      load.report({ name: 'LCP', value: 90_000 });
      load.end();
      return onDone.mock.calls.map(([props]) => props);
    };
    const complete = { ...context, fcp: 60_000, ttfb: 320, lcp: 90_000 };

    it('drops a load that was hidden before first content', () => {
      expect(
        run([
          { name: 'visible', startTime: 0 },
          { name: 'hidden', startTime: 900 },
          { name: 'visible', startTime: 59_900 },
        ]),
      ).toEqual([]);
    });

    it('drops only LCP when hidden between first and largest content', () => {
      const { lcp, ...withoutLcp } = complete;
      expect(lcp).toBe(90_000);
      expect(
        run([
          { name: 'visible', startTime: 0 },
          { name: 'hidden', startTime: 61_000 },
          { name: 'visible', startTime: 89_000 },
        ]),
      ).toEqual([withoutLcp]);
    });

    it.each([
      ['hidden only afterwards', [{ name: 'hidden', startTime: 90_001 }]],
      ['never hidden', [{ name: 'visible', startTime: 0 }]],
      ['a browser without the entries', []],
    ])('keeps a load that was %s', (_label, visibility) => {
      expect(run(visibility)).toEqual([complete]);
    });

    it('keeps a prerendered load, hidden until it was opened', () => {
      expect(
        run([{ name: 'hidden', startTime: 0 }], {
          responseStart: 5_320,
          activationStart: 5_000,
        }),
      ).toEqual([complete]);
    });
  });

  it('adds the app start', () => {
    const onDone = vi.fn();
    const load = createPageLoad(
      { ...context, appStartedAt: TIME_ORIGIN - 1_200 },
      onDone,
    );
    load.report({ name: 'FCP', value: 800 });
    load.end();
    expect(onDone.mock.calls[0][0]).toEqual({
      ...context,
      fcp: 800,
      ttfb: 320,
      appStart: 2_000,
    });
  });
});
