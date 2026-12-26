// @vitest-environment jsdom

/**
 * Page-load timing with the real web-vitals bundled in Next and the real
 * next/link; only the browser's performance entries are faked.
 */
import { createRequire } from 'node:module';

import { SESSION_COOKIE, VISITOR_COOKIE } from '@/lib/analytics/constants';
import { MAX_LOAD_MS } from '@/lib/analytics/loadTimes';
import { fireEvent, render, screen } from '@testing-library/react';
import mockRouter from 'next-router-mock';
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import Link from 'next/link';
import { createElement, type ReactNode, StrictMode, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nodeRequire = createRequire(import.meta.url);
const TIME_ORIGIN = Date.now();
const PRODUCT_ID = '0b9a7e6c-3f1d-4e2a-9c8b-7a6d5e4f3a2b';

type ClientModule = typeof import('@/lib/analytics/client');
type Entry = { name?: string; startTime: number };

class FakeObserver {
  static supportedEntryTypes: string[] = [];

  static active: Array<{
    type: string;
    pending: Entry[];
    deliver(): void;
  }> = [];

  type = '';

  pending: Entry[] = [];

  callback: (list: { getEntries(): Entry[] }) => void;

  constructor(callback: FakeObserver['callback']) {
    this.callback = callback;
  }

  observe({ type }: { type: string }) {
    this.type = type;
    FakeObserver.active.push(this);
  }

  takeRecords() {
    const records = this.pending;
    this.pending = [];
    return records;
  }

  disconnect() {
    FakeObserver.active = FakeObserver.active.filter((o) => o !== this);
  }

  deliver() {
    const records = this.takeRecords();
    if (records.length) this.callback({ getEntries: () => records });
  }
}

let analytics: ClientModule;
let beacon: ReturnType<typeof vi.fn>;
let clock = 0;
let activationStart = 0;
let paints: Entry[] = [];
let visibilityStates: Entry[] = [];
let listeners: Array<() => void> = [];

/** The browser paints: `deliver: false` leaves the entry waiting. */
function paint(type: string, entry: Entry, deliver = true) {
  FakeObserver.active
    .filter((observer) => observer.type === type)
    .forEach((observer) => {
      observer.pending.push(entry);
      if (deliver) observer.deliver();
    });
}
const firstContent = (startTime: number) =>
  paint('paint', { name: 'first-contentful-paint', startTime });
const largestContent = (startTime: number, deliver = true) =>
  paint('largest-contentful-paint', { startTime }, deliver);

/** Records listeners so one test's page doesn't live on in the next. */
function trackListeners(target: EventTarget) {
  const original = target.addEventListener;
  vi.spyOn(target, 'addEventListener').mockImplementation(
    (type: string, listener: any, options?: any) => {
      listeners.push(() => target.removeEventListener(type, listener, options));
      return original.call(target, type, listener, options);
    },
  );
}

function createRouter(pathname: string, locale = 'ru') {
  const handlers = new Map<string, Set<(...args: any[]) => void>>();
  const router = {
    locale,
    pathname,
    events: {
      on(event: string, handler: (...args: any[]) => void) {
        if (!handlers.has(event)) handlers.set(event, new Set());
        handlers.get(event)!.add(handler);
      },
      off(event: string, handler: (...args: any[]) => void) {
        handlers.get(event)?.delete(handler);
      },
    },
    emit(event: string, ...args: any[]) {
      handlers.get(event)?.forEach((handler) => handler(...args));
    },
    start(url: string, shallow = false) {
      router.emit('routeChangeStart', url, { shallow });
    },
    complete(url: string, route: string, shallow = false) {
      router.pathname = route;
      router.emit('routeChangeComplete', url, { shallow });
    },
    navigate(url: string, route: string, tookMs = 0) {
      router.start(url);
      clock += tookMs;
      router.complete(url, route);
    },
  };
  return router;
}

function PageLoad(): null {
  analytics.usePageLoadTiming();
  return null;
}

/** Mounts the tracker the way `_app` does: a page's effects run first. */
function openPage(
  url: string,
  route: string,
  { children, strict }: { children?: ReactNode; strict?: boolean } = {},
) {
  window.history.replaceState({}, '', url);
  mockRouter.pathname = route;
  const router = createRouter(route);
  function Page() {
    analytics.useProductView(route === '/product/[slug]' ? PRODUCT_ID : null);
    return createElement('main', null, children);
  }
  function App() {
    useEffect(() => analytics.initAnalytics(router), []);
    return createElement(
      'div',
      null,
      createElement(PageLoad),
      createElement(Page),
    );
  }
  const app = createElement(App);
  render(strict ? createElement(StrictMode, null, app) : app);
  return router;
}

/** A new document in the same tab: fresh modules, same storage. */
async function newDocument() {
  listeners.forEach((remove) => remove());
  listeners = [];
  FakeObserver.active = [];
  vi.resetModules();
  // web-vitals keeps state per document too, so it is loaded afresh.
  vi.doMock('next/web-vitals', () => {
    ['next/dist/compiled/web-vitals', 'next/web-vitals'].forEach((id) => {
      delete nodeRequire.cache[nodeRequire.resolve(id)];
    });
    delete nodeRequire.cache[
      nodeRequire.resolve('next/dist/client/web-vitals')
    ];
    return { ...nodeRequire('next/web-vitals') };
  });
  analytics = await import('@/lib/analytics/client');
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
}

function hide() {
  setVisibility('hidden');
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
}

const pageHide = () => window.dispatchEvent(new Event('pagehide'));

function restoreFromCache() {
  setVisibility('visible');
  const event = new Event('pageshow');
  Object.defineProperty(event, 'persisted', { value: true });
  window.dispatchEvent(event);
}

function setPrerendering(value: boolean) {
  Object.defineProperty(document, 'prerendering', {
    configurable: true,
    get: () => value,
  });
}

function readText(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob);
  });
}

/** Events that have left the page: nothing here flushes the queue. */
async function sentEvents(name?: string) {
  const payloads = await Promise.all(
    beacon.mock.calls.map(async ([, blob]) => JSON.parse(await readText(blob))),
  );
  return payloads
    .flatMap((payload) => payload.events)
    .filter((event) => !name || event.name === name);
}

/** Props of the page_load events, including those still queued. */
async function pageLoads() {
  analytics.flush();
  return (await sentEvents('page_load')).map((event) => event.props);
}

beforeEach(async () => {
  clock = 0;
  activationStart = 0;
  paints = [];
  visibilityStates = [];
  FakeObserver.supportedEntryTypes = ['paint', 'largest-contentful-paint'];
  setVisibility('visible');
  setPrerendering(false);
  window.sessionStorage.clear();
  window.localStorage.clear();
  [VISITOR_COOKIE, SESSION_COOKIE].forEach((name) => {
    document.cookie = `${name}=; Max-Age=0; Path=/`;
  });
  beacon = vi.fn().mockReturnValue(true);
  Object.defineProperty(window.navigator, 'sendBeacon', {
    configurable: true,
    writable: true,
    value: beacon,
  });
  vi.stubGlobal('PerformanceObserver', FakeObserver);
  vi.stubGlobal('performance', {
    timeOrigin: TIME_ORIGIN,
    now: () => clock,
    getEntriesByName: (name: string) => paints.filter((p) => p.name === name),
    // Next's router marks route changes.
    mark: (): void => {},
    getEntriesByType: (type: string) => {
      if (type === 'visibility-state') return visibilityStates;
      return type === 'navigation'
        ? [{ type: 'navigate', responseStart: 210.3, activationStart }]
        : [];
    },
  });
  trackListeners(window);
  trackListeners(document);
  await newDocument();
});

afterEach(() => {
  listeners.forEach((remove) => remove());
  listeners = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.doUnmock('next/web-vitals');
  // eslint-disable-next-line no-underscore-dangle
  delete (window as any).__XMOBILE_APP_STARTED_AT__;
});

const PRODUCT_LOAD = {
  page: 'product',
  site: 'main',
  device: 'desktop',
  fcp: 801,
  ttfb: 210,
};

describe('page_load', () => {
  it('is sent once, with LCP, on the first tap', async () => {
    openPage('/product/a', '/product/[slug]');
    firstContent(800.7);
    largestContent(1200);
    largestContent(1900.2);
    expect(await pageLoads()).toEqual([]);

    fireEvent.click(document.body);
    fireEvent.click(document.body);
    hide();
    pageHide();
    expect(await pageLoads()).toEqual([{ ...PRODUCT_LOAD, lcp: 1900 }]);
  });

  it('uses first content painted before the app started', async () => {
    paints = [{ name: 'first-contentful-paint', startTime: 800.7 }];
    openPage('/product/a', '/product/[slug]');
    hide();
    expect(await sentEvents('page_load')).toMatchObject([
      { props: PRODUCT_LOAD },
    ]);
  });

  it('names the relay address', async () => {
    const { jsdom } = globalThis as any;
    jsdom.reconfigure({ url: 'https://www.xmobiletm.com/' });
    try {
      const router = openPage('/product/a', '/product/[slug]');
      firstContent(800.7);
      router.navigate('/cart', '/cart');
      expect(await pageLoads()).toEqual([{ ...PRODUCT_LOAD, site: 'relay' }]);
      expect((await sentEvents('page_view'))[1].props.site).toBe('relay');
    } finally {
      jsdom.reconfigure({ url: 'http://localhost:3000/' });
    }
  });

  it('is recorded once under StrictMode', async () => {
    openPage('/product/a', '/product/[slug]', { strict: true });
    firstContent(800);
    largestContent(1900);
    fireEvent.click(document.body);
    hide();
    expect(await pageLoads()).toHaveLength(1);
  });

  it('is not sent without first content', async () => {
    openPage('/product/a', '/product/[slug]');
    largestContent(1900);
    hide();
    pageHide();
    expect(await sentEvents('page_load')).toEqual([]);
    expect(await sentEvents('page_view')).toHaveLength(1);
  });

  it('is not sent when the visitor was away before the app started', async () => {
    paints = [{ name: 'first-contentful-paint', startTime: 120_000 }];
    visibilityStates = [
      { name: 'visible', startTime: 0 },
      { name: 'hidden', startTime: 900 },
      { name: 'visible', startTime: 119_900 },
    ];
    openPage('/product/a', '/product/[slug]');
    hide();
    expect(await pageLoads()).toEqual([]);
    expect(await sentEvents('page_view')).toHaveLength(1);
  });

  it('clamps very long loads', async () => {
    openPage('/product/a', '/product/[slug]');
    firstContent(MAX_LOAD_MS + 5_000);
    hide();
    expect((await pageLoads())[0].fcp).toBe(MAX_LOAD_MS);
  });

  it('is dated by the load and starts no session of its own', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const loadedAt = Date.now();
    openPage('/product/a', '/product/[slug]');
    firstContent(800);
    analytics.flush();
    expect(document.cookie).toContain(SESSION_COOKIE);

    // The visitor leaves the page open for 40 minutes, then closes it.
    vi.setSystemTime(loadedAt + 40 * 60_000);
    hide();
    const [event] = await sentEvents('page_load');
    expect(event.ts).toBe(loadedAt);
    expect(document.cookie).not.toContain(SESSION_COOKIE);
  });

  it('is not sent when the page was left open for over an hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    openPage('/product/a', '/product/[slug]');
    firstContent(800);
    vi.setSystemTime(Date.now() + 61 * 60_000);
    hide();
    expect(await pageLoads()).toEqual([]);
    expect(await sentEvents('page_view')).toHaveLength(1);
  });

  describe('when the page is left', () => {
    // LCP is only finalized by these events, so web-vitals must hear them
    // before the tracker sends its last beacon.
    it.each([
      ['hidden', hide],
      ['unloaded (pagehide alone)', pageHide],
    ])('the last beacon has the final LCP: %s', async (_label, leave) => {
      openPage('/product/a', '/product/[slug]');
      firstContent(800.7);
      largestContent(1500);
      // Painted, but not handed to the page yet.
      largestContent(1900, false);
      leave();
      expect((await sentEvents('page_load')).map((e) => e.props)).toEqual([
        { ...PRODUCT_LOAD, lcp: 1900 },
      ]);
      expect(beacon).toHaveBeenCalledTimes(1);
    });

    it('registers for pagehide after web-vitals, for old browsers', () => {
      // They ignore the capture phase on the event's own target. The page's
      // product_view is what registers the tracker's listeners here.
      const order: string[] = [];
      vi.mocked(window.addEventListener).mockImplementation(
        (type: string, _listener: any, options?: any) => {
          if (type === 'pagehide') {
            order.push(options === true ? 'web-vitals' : 'tracker');
          }
        },
      );
      openPage('/product/a', '/product/[slug]');
      expect(order.filter((id) => id === 'tracker')).toHaveLength(1);
      expect(order.length).toBeGreaterThan(1);
      expect(order[order.length - 1]).toBe('tracker');
    });
  });

  describe('browsers without LCP', () => {
    beforeEach(() => {
      FakeObserver.supportedEntryTypes = ['paint'];
    });

    it.each([
      ['hidden', hide],
      ['pagehide', pageHide],
    ])('finishes when the page is left: %s', async (_label, leave) => {
      openPage('/product/a', '/product/[slug]');
      firstContent(800.7);
      fireEvent.click(document.body);
      expect(await pageLoads()).toEqual([]);
      leave();
      expect((await sentEvents('page_load')).map((e) => e.props)).toEqual([
        PRODUCT_LOAD,
      ]);
    });

    it('finishes at the first route change, as the page that loaded', async () => {
      const router = openPage('/product/a', '/product/[slug]');
      firstContent(800.7);
      router.navigate('/cart', '/cart');
      expect(await pageLoads()).toEqual([PRODUCT_LOAD]);
      router.navigate('/', '/');
      hide();
      expect(await pageLoads()).toHaveLength(1);
    });
  });

  it('sends nothing, and breaks nothing, without PerformanceObserver', async () => {
    vi.stubGlobal('PerformanceObserver', undefined);
    const router = openPage('/product/a', '/product/[slug]');
    router.navigate('/cart', '/cart');
    hide();
    expect(await pageLoads()).toEqual([]);
    expect(await sentEvents('page_view')).toHaveLength(2);
  });

  describe('route changes', () => {
    it('keeps LCP when a tapped next/link starts the navigation', async () => {
      const router = createRouter('/product/[slug]');
      const pushed: string[] = [];
      const nextRouter = {
        ...mockRouter,
        prefetch: async (): Promise<void> => {},
        beforePopState: (): void => {},
        push: async (href: string) => {
          pushed.push(href);
          router.navigate(href, '/cart');
          return true;
        },
      };
      window.history.replaceState({}, '', '/product/a');
      mockRouter.pathname = '/product/[slug]';
      function App() {
        useEffect(() => analytics.initAnalytics(router), []);
        return createElement(
          RouterContext.Provider,
          { value: nextRouter as any },
          createElement(PageLoad),
          createElement(Link, { href: '/cart' }, 'Cart'),
        );
      }
      render(createElement(App));
      firstContent(800.7);
      largestContent(1900, false);

      fireEvent.click(screen.getByText('Cart'));
      expect(pushed).toEqual(['/cart']);
      // The next page paints something bigger.
      largestContent(7000);
      hide();
      expect(await pageLoads()).toEqual([{ ...PRODUCT_LOAD, lcp: 1900 }]);
    });

    it("never takes the next page's LCP after a navigation without a tap", async () => {
      const router = openPage('/', '/');
      firstContent(800.7);
      largestContent(1000);
      // The app opens a notification's target.
      router.navigate('/product/a', '/product/[slug]');
      largestContent(7000);
      fireEvent.click(document.body);
      hide();
      expect(await pageLoads()).toEqual([{ ...PRODUCT_LOAD, page: 'home' }]);
    });

    it('drops the load when it is left before first content', async () => {
      const router = openPage('/', '/');
      router.start('/product/a');
      firstContent(800);
      router.complete('/product/a', '/product/[slug]');
      largestContent(1900);
      hide();
      expect(await pageLoads()).toEqual([]);
    });

    it('goes on through query-only and shallow changes', async () => {
      const router = openPage('/product/a', '/product/[slug]');
      firstContent(800.7);
      router.navigate('/product/a?color=red', '/product/[slug]');
      router.start('/product/b', true);
      router.complete('/product/b', '/product/[slug]', true);
      largestContent(1900);
      fireEvent.click(document.body);
      expect(await pageLoads()).toEqual([{ ...PRODUCT_LOAD, lcp: 1900 }]);
    });

    it('ends at a language switch on the same path', async () => {
      const router = openPage('/product/a', '/product/[slug]');
      firstContent(800.7);
      router.navigate('/tk/product/a', '/product/[slug]');
      largestContent(7000);
      hide();
      expect(await pageLoads()).toEqual([PRODUCT_LOAD]);
    });
  });

  describe('what is not a load', () => {
    it('ignores a back/forward-cache restore', async () => {
      openPage('/product/a', '/product/[slug]');
      firstContent(800);
      largestContent(1900);
      hide();
      pageHide();
      restoreFromCache();
      // web-vitals reports the restore's own FCP and LCP two frames later.
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
      hide();
      expect(await pageLoads()).toHaveLength(1);
      expect(await sentEvents('page_view')).toHaveLength(2);
    });

    it('ignores a restore of a page that had no first content', async () => {
      openPage('/product/a', '/product/[slug]');
      pageHide();
      restoreFromCache();
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
      hide();
      expect(await pageLoads()).toEqual([]);
    });

    it('skips a technical reload, but not a later one', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      openPage('/product/a', '/product/[slug]');
      firstContent(800);
      hide();

      setVisibility('visible');
      await newDocument();
      openPage('/product/a', '/product/[slug]');
      firstContent(700);
      hide();
      expect(await pageLoads()).toHaveLength(1);

      vi.setSystemTime(Date.now() + 60_000);
      setVisibility('visible');
      await newDocument();
      openPage('/product/a', '/product/[slug]');
      firstContent(600);
      hide();
      expect((await pageLoads()).map((props) => props.fcp)).toEqual([800, 600]);
    });

    it('sends nothing for a prerendered page that is never opened', async () => {
      setPrerendering(true);
      setVisibility('hidden');
      openPage('/product/a', '/product/[slug]');
      pageHide();
      expect(await pageLoads()).toEqual([]);
    });

    it('times a prerendered page from the moment it is opened', async () => {
      setPrerendering(true);
      setVisibility('hidden');
      openPage('/product/a', '/product/[slug]');
      setPrerendering(false);
      setVisibility('visible');
      activationStart = 5000;
      document.dispatchEvent(new Event('prerenderingchange'));
      firstContent(5040);
      largestContent(5060);
      hide();
      expect(await pageLoads()).toEqual([
        { ...PRODUCT_LOAD, fcp: 40, ttfb: 0, lcp: 60 },
      ]);
    });
  });

  describe('staff', () => {
    it('is not recorded for a browser marked as staff', async () => {
      window.localStorage.setItem(analytics.STAFF_OPT_OUT_STORAGE_KEY, '1');
      openPage('/product/a', '/product/[slug]');
      firstContent(800);
      // The staff session has ended; like the page view, the load is gone.
      analytics.setStaffOptOut(false);
      hide();
      expect(await pageLoads()).toEqual([]);
      expect(await sentEvents('page_view')).toEqual([]);
    });

    it('is dropped when the session turns out to be staff', async () => {
      openPage('/product/a', '/product/[slug]');
      firstContent(800);
      analytics.setStaffOptOut(true);
      // Signing out doesn't bring back the load of a staff member.
      analytics.setStaffOptOut(false);
      hide();
      expect(await pageLoads()).toEqual([]);
    });

    it('is judged by the page that loaded, not the one on screen later', async () => {
      const router = openPage('/admin/banners', '/admin/banners');
      firstContent(800);
      router.navigate('/product/a', '/product/[slug]');
      hide();
      expect(await pageLoads()).toEqual([]);

      setVisibility('visible');
      await newDocument();
      const shop = openPage('/product/b', '/product/[slug]');
      firstContent(800.7);
      largestContent(1900);
      fireEvent.click(document.body);
      shop.navigate('/admin', '/admin');
      expect(await pageLoads()).toEqual([{ ...PRODUCT_LOAD, lcp: 1900 }]);
    });
  });

  describe('app start', () => {
    const setAppStart = (value: unknown) => {
      // eslint-disable-next-line no-underscore-dangle
      (window as any).__XMOBILE_APP_STARTED_AT__ = value;
    };

    it('is added to the first load only', async () => {
      setAppStart(TIME_ORIGIN - 1_500);
      openPage('/', '/');
      firstContent(800);
      hide();
      expect((await pageLoads())[0].appStart).toBe(2_300);

      setVisibility('visible');
      await newDocument();
      openPage('/cart', '/cart');
      firstContent(700);
      hide();
      const loads = await pageLoads();
      expect(loads).toHaveLength(2);
      expect(loads[1]).not.toHaveProperty('appStart');
    });

    it('is used up by a first load that sent nothing', async () => {
      setAppStart(TIME_ORIGIN - 1_500);
      openPage('/', '/');
      hide();

      setVisibility('visible');
      await newDocument();
      openPage('/cart', '/cart');
      firstContent(700);
      hide();
      const loads = await pageLoads();
      expect(loads).toHaveLength(1);
      expect(loads[0]).not.toHaveProperty('appStart');
    });

    it('is dropped, not clamped, for a process started long before', async () => {
      setAppStart(TIME_ORIGIN - MAX_LOAD_MS);
      openPage('/', '/');
      firstContent(800);
      hide();
      const loads = await pageLoads();
      expect(loads).toHaveLength(1);
      expect(loads[0]).not.toHaveProperty('appStart');
    });
  });
});

describe('in-app navigation times', () => {
  async function pageViews() {
    analytics.flush();
    return (await sentEvents('page_view')).map(({ props }) => ({
      path: props.path,
      navMs: props.navMs,
      page: props.page,
      site: props.site,
    }));
  }
  const untimed: Record<string, unknown> = {
    navMs: undefined,
    page: undefined,
    site: undefined,
  };

  it("adds the time, the destination's page type and the site", async () => {
    const router = openPage('/', '/');
    router.navigate('/product/a', '/product/[slug]', 420.6);
    expect(await pageViews()).toEqual([
      { path: '/', ...untimed },
      { path: '/product/a', navMs: 421, page: 'product', site: 'main' },
    ]);
  });

  it('times a language switch', async () => {
    const router = openPage('/', '/');
    router.start('/tk');
    clock += 300;
    router.locale = 'tk';
    router.complete('/tk', '/');
    expect(await pageViews()).toEqual([
      { path: '/', ...untimed },
      { path: '/', navMs: 300, page: 'home', site: 'main' },
    ]);
  });

  it('does not time query-only or shallow changes', async () => {
    const router = openPage('/product', '/product');
    router.navigate('/product?page=2', '/product', 500);
    router.start('/product/b', true);
    clock += 100;
    router.complete('/product/b', '/product/[slug]', true);
    router.navigate('/cart', '/cart', 50);
    expect(await pageViews()).toEqual([
      { path: '/product', ...untimed },
      { path: '/product/b', ...untimed },
      { path: '/cart', navMs: 50, page: 'cart', site: 'main' },
    ]);
  });

  it('times only the navigation that replaced a cancelled one', async () => {
    const router = openPage('/', '/');
    router.start('/product/a');
    clock += 5_000;
    router.emit('routeChangeError', { cancelled: true }, '/product/a', {});
    router.start('/cart');
    clock += 80;
    // The first one's chunk fails late; it must not stop the second's clock.
    router.emit('routeChangeError', new Error('chunk'), '/product/a', {});
    clock += 20;
    router.complete('/cart', '/cart');
    expect(await pageViews()).toEqual([
      { path: '/', ...untimed },
      { path: '/cart', navMs: 100, page: 'cart', site: 'main' },
    ]);
  });

  describe("with Next's own router", () => {
    /** Next's Router; page data takes `tookMs` of the fake clock to arrive. */
    function createNextRouter(
      data: Record<string, { tookMs: number; redirect?: string }>,
    ) {
      const fetched = new Set<string>();
      vi.stubEnv('__NEXT_I18N_SUPPORT', 'true');
      vi.stubGlobal('scrollTo', (): void => {});
      vi.stubGlobal('__NEXT_DATA__', { props: {}, buildId: 'x' });
      vi.stubGlobal('__MIDDLEWARE_MATCHERS', []);
      vi.stubGlobal('fetch', async (href: string) => {
        const path = new URL(href).pathname;
        const { tookMs, redirect } = data[path];
        // Next fetches static pages again in the background; nobody waits.
        if (!fetched.has(path)) clock += tookMs;
        fetched.add(path);
        const pageProps = redirect
          ? { __N_REDIRECT: redirect, __N_REDIRECT_STATUS: 307 }
          : {};
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          text: async () => JSON.stringify({ pageProps, __N_SSG: true }),
        };
      });
      const { default: Router } = nodeRequire(
        'next/dist/shared/lib/router/router',
      );
      const pages = [
        '/',
        '/cart',
        '/category/[slug]',
        '/product-category/[categorySlug]',
      ];
      vi.stubGlobal('__BUILD_MANIFEST', {
        __rewrites: { beforeFiles: [], afterFiles: [], fallback: [] },
        sortedPages: pages,
      });
      const Page = (): null => null;
      const router = new Router('/', {}, '/', {
        initialProps: {},
        App: Page,
        wrapApp: Page,
        Component: Page,
        isFallback: false,
        subscription: async (): Promise<void> => {},
        locale: 'ru',
        locales: ['ru', 'tk'],
        defaultLocale: 'ru',
        domainLocales: [],
        isPreview: false,
        pageLoader: {
          getPageList: async () => pages,
          getMiddleware: async (): Promise<unknown[]> => [],
          loadPage: async () => ({
            page: Page,
            mod: { __N_SSG: true },
            styleSheets: [] as unknown[],
          }),
          getDataHref: ({ asPath }: { asPath: string }) =>
            `http://localhost:3000${asPath}`,
          _isSsg: async () => true,
        },
      });
      const events: string[] = [];
      ['routeChangeStart', 'routeChangeError', 'routeChangeComplete'].forEach(
        (name) => Router.events.on(name, () => events.push(name)),
      );
      const stop = analytics.initAnalytics({
        get locale() {
          return router.locale;
        },
        get pathname() {
          return router.pathname;
        },
        events: Router.events,
      });
      return { router, events, stop };
    }

    afterEach(() => vi.unstubAllEnvs());

    it('counts the wait for a redirect too', async () => {
      const { router, events, stop } = createNextRouter({
        '/category/phones': {
          tookMs: 600,
          redirect: '/product-category/phones',
        },
        '/product-category/phones': { tookMs: 300 },
      });
      await router.push('/category/phones');
      stop();
      expect(events).toEqual([
        'routeChangeStart',
        'routeChangeStart',
        'routeChangeComplete',
      ]);
      expect((await pageViews()).slice(1)).toEqual([
        {
          path: '/product-category/phones',
          navMs: 900,
          page: 'category',
          site: 'main',
        },
      ]);
    });

    it('starts over when a navigation is cancelled by another', async () => {
      const { router, events, stop } = createNextRouter({
        '/category/phones': { tookMs: 0 },
        '/cart': { tookMs: 80 },
      });
      // Its data never arrives.
      const answer = globalThis.fetch;
      vi.stubGlobal('fetch', (href: string) =>
        href.endsWith('/category/phones')
          ? new Promise(() => {})
          : answer(href),
      );
      router.push('/category/phones');
      await vi.waitFor(() => expect(events).toEqual(['routeChangeStart']));
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      clock += 5_000;
      await router.push('/cart');
      stop();
      expect(events).toEqual([
        'routeChangeStart',
        'routeChangeError',
        'routeChangeStart',
        'routeChangeComplete',
      ]);
      expect((await pageViews()).slice(1)).toEqual([
        { path: '/cart', navMs: 80, page: 'cart', site: 'main' },
      ]);
    });
  });

  it('starts over after a failure reported without the locale prefix', async () => {
    const router = openPage('/tk', '/');
    router.start('/tk/product/a');
    clock += 5_000;
    router.emit('routeChangeError', new Error('render'), '/product/a', {});
    router.navigate('/tk/cart', '/cart', 80);
    expect((await pageViews())[1]).toMatchObject({ path: '/cart', navMs: 80 });
  });

  it('does not time a redirect whose first part was spent away', async () => {
    const router = openPage('/', '/');
    router.start('/category/phones');
    hide();
    setVisibility('visible');
    router.navigate('/product-category/phones', '/product', 80);
    router.navigate('/cart', '/cart', 50);
    expect((await pageViews()).slice(1)).toMatchObject([
      { path: '/product-category/phones', ...untimed },
      { path: '/cart', navMs: 50 },
    ]);
  });

  it('times the first navigation after a restore', async () => {
    const router = openPage('/', '/');
    router.start('/product/a');
    pageHide();
    restoreFromCache();
    router.navigate('/cart', '/cart', 50);
    expect((await pageViews()).pop()).toMatchObject({
      path: '/cart',
      navMs: 50,
    });
  });

  it('forgets a failed navigation', async () => {
    const router = openPage('/', '/');
    router.start('/product/a');
    clock += 5_000;
    router.emit('routeChangeError', new Error('chunk'), '/product/a', {});
    router.complete('/product/a', '/product/[slug]');
    expect((await pageViews())[1]).toEqual({ path: '/product/a', ...untimed });
  });

  it('does not time a navigation the visitor left the page during', async () => {
    const router = openPage('/', '/');
    router.start('/product/a');
    hide();
    clock += 60_000;
    setVisibility('visible');
    router.complete('/product/a', '/product/[slug]');

    setVisibility('hidden');
    router.navigate('/cart', '/cart', 60_000);
    expect(await pageViews()).toEqual([
      { path: '/', ...untimed },
      { path: '/product/a', ...untimed },
      { path: '/cart', ...untimed },
    ]);
  });

  it('does not time a back/forward-cache restore', async () => {
    openPage('/product/a', '/product/[slug]');
    pageHide();
    clock += 9_000;
    restoreFromCache();
    expect(await pageViews()).toEqual([
      { path: '/product/a', ...untimed },
      { path: '/product/a', ...untimed },
    ]);
  });
});
