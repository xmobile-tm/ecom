/* eslint-disable max-classes-per-file, no-useless-constructor, no-empty-function */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { describe, expect, it, vi } from 'vitest';

const SW_SOURCE = fs.readFileSync(
  path.resolve(process.cwd(), 'public/sw.js'),
  'utf8',
);

const ORIGIN = 'https://xmobile.com.tm';
const SHEET_CACHE = 'xmobile-price-sheet-v1';
const NOTIF_CACHE = 'xmobile-notifications-v1';
const FIVE_MINUTES_MS = 5 * 60 * 1000;

interface FakeRequest {
  url: string;
  method: string;
  mode: string;
  referrer: string;
}

class FakeCache {
  readonly store = new Map<string, Response>();

  readonly putLog: string[] = [];

  constructor(private readonly origin: string) {}

  private normalize(key: string | { url: string }): string {
    const raw = typeof key === 'string' ? key : key.url;
    return new URL(raw, this.origin).href;
  }

  async put(key: string | { url: string }, response: Response): Promise<void> {
    const href = this.normalize(key);
    this.putLog.push(new URL(href).pathname + new URL(href).search);
    this.store.set(href, response.clone());
  }

  async match(key: string | { url: string }): Promise<Response | undefined> {
    const hit = this.store.get(this.normalize(key));
    return hit ? hit.clone() : undefined;
  }

  async delete(key: string | { url: string }): Promise<boolean> {
    return this.store.delete(this.normalize(key));
  }

  async keys(): Promise<Array<{ url: string }>> {
    return Array.from(this.store.keys()).map((url) => ({ url }));
  }

  pathnames(): string[] {
    return Array.from(this.store.keys()).map(
      (href) => new URL(href).pathname + new URL(href).search,
    );
  }
}

class FakeCacheStorage {
  readonly buckets = new Map<string, FakeCache>();

  openMock: ReturnType<typeof vi.fn<(name: string) => Promise<FakeCache>>>;

  constructor(private readonly origin: string) {
    this.openMock = vi.fn(async (name: string) => {
      let bucket = this.buckets.get(name);
      if (!bucket) {
        bucket = new FakeCache(this.origin);
        this.buckets.set(name, bucket);
      }
      return bucket;
    });
  }

  async open(name: string): Promise<FakeCache> {
    return this.openMock(name);
  }

  async keys(): Promise<string[]> {
    return Array.from(this.buckets.keys());
  }

  async delete(name: string): Promise<boolean> {
    return this.buckets.delete(name);
  }
}

function htmlResponse(
  body: string,
  init: { status?: number; contentType?: string; redirected?: boolean } = {},
): Response {
  const res = new Response(body, {
    status: init.status ?? 200,
    headers: { 'content-type': init.contentType ?? 'text/html; charset=utf-8' },
  });
  if (init.redirected) {
    Object.defineProperty(res, 'redirected', { value: true });
  }
  return res;
}

function loadServiceWorker(
  fetchImpl: (
    input: string | FakeRequest,
    init?: RequestInit,
  ) => Promise<Response> = async () =>
    new Response('not mocked', { status: 500 }),
  options: { origin?: string } = {},
) {
  const origin = options.origin ?? ORIGIN;
  const listeners = new Map<string, Array<(event: any) => void>>();
  const cacheStorage = new FakeCacheStorage(origin);
  const fetchMock = vi.fn(fetchImpl);
  const warnMock = vi.fn();
  let now = 1_700_000_000_000;
  const FakeDate = new Proxy(Date, {
    get(target, prop) {
      if (prop === 'now') {
        return () => now;
      }
      return Reflect.get(target, prop);
    },
  });

  const clients = {
    claim: vi.fn().mockResolvedValue(undefined),
    matchAll: vi.fn().mockResolvedValue([]),
    openWindow: vi.fn().mockResolvedValue(null),
  };

  const selfObj = {
    addEventListener: vi.fn((type: string, handler: (event: any) => void) => {
      const existing = listeners.get(type) ?? [];
      existing.push(handler);
      listeners.set(type, existing);
    }),
    skipWaiting: vi.fn(),
    registration: {
      scope: `${origin}/`,
      showNotification: vi.fn().mockResolvedValue(undefined),
    },
    // Matches swPush.test.ts: only origin is exposed on self.location
    location: { origin },
    clients,
  };

  const context = vm.createContext({
    self: selfObj,
    caches: cacheStorage,
    clients,
    URL,
    Date: FakeDate,
    fetch: fetchMock,
    Response,
    Headers,
    console: { log: vi.fn(), warn: warnMock, error: vi.fn() },
    importScripts: vi.fn(() => {
      throw new Error('CDN unreachable');
    }),
  });

  vm.runInContext(SW_SOURCE, context, { filename: 'public/sw.js' });

  const advanceTime = (ms: number) => {
    now += ms;
  };

  const dispatchActivate = async () => {
    const handlers = listeners.get('activate') ?? [];
    const waitPromises: Promise<unknown>[] = [];
    for (const handler of handlers) {
      handler({
        waitUntil: (p: Promise<unknown>) => {
          waitPromises.push(Promise.resolve(p));
        },
      });
    }
    await Promise.all(waitPromises);
  };

  const dispatchMessage = (data: unknown) => {
    const handlers = listeners.get('message') ?? [];
    const waitPromises: Promise<unknown>[] = [];
    for (const handler of handlers) {
      handler({
        data,
        waitUntil: (p: Promise<unknown>) => {
          waitPromises.push(Promise.resolve(p));
        },
      });
    }
    return Promise.all(waitPromises);
  };

  const dispatchFetch = (req: Partial<FakeRequest> & { url: string }) => {
    const handlers = listeners.get('fetch') ?? [];
    expect(handlers).toHaveLength(1);
    let responsePromise: Promise<Response> | null = null;
    const waitPromises: Promise<unknown>[] = [];
    const respondWith = vi.fn((p: Promise<Response> | Response) => {
      responsePromise = Promise.resolve(p);
    });
    const waitUntil = vi.fn((p: Promise<unknown>) => {
      waitPromises.push(Promise.resolve(p));
    });
    const request: FakeRequest = {
      url: req.url,
      method: req.method ?? 'GET',
      mode: req.mode ?? 'cors',
      referrer: req.referrer ?? '',
    };
    handlers[0]({ request, respondWith, waitUntil });
    const waitForBackground = async () => {
      if (responsePromise) {
        await responsePromise.catch(() => {});
      }
      await Promise.all(waitPromises);
    };
    return { respondWith, waitUntil, responsePromise, waitForBackground };
  };

  return {
    cacheStorage,
    fetchMock,
    warnMock,
    advanceTime,
    dispatchActivate,
    dispatchMessage,
    dispatchFetch,
  };
}

describe('public/sw.js price sheet offline support', () => {
  it('keeps both notification and price-sheet caches on activate and deletes older caches', async () => {
    const { cacheStorage, dispatchActivate } = loadServiceWorker();
    await cacheStorage.open(NOTIF_CACHE);
    await cacheStorage.open(SHEET_CACHE);
    await cacheStorage.open('xmobile-stale-v0');
    await cacheStorage.open('unrelated-cache');

    await dispatchActivate();

    const remaining = await cacheStorage.keys();
    expect(remaining).toEqual(
      expect.arrayContaining([NOTIF_CACHE, SHEET_CACHE]),
    );
    expect(remaining).toHaveLength(2);
  });

  it('passes through non-sheet pages, APIs, POST, cross-origin, and non-sheet assets without respondWith', () => {
    const { dispatchFetch } = loadServiceWorker();

    const cases: Array<Partial<FakeRequest> & { url: string }> = [
      { url: `${ORIGIN}/`, mode: 'navigate' },
      { url: `${ORIGIN}/admin/prices/update`, mode: 'navigate' },
      { url: `${ORIGIN}/de/admin/prices/sheet`, mode: 'navigate' },
      { url: `${ORIGIN}/admin/prices/sheet/extra`, mode: 'navigate' },
      { url: `${ORIGIN}/admin/prices/sheet`, mode: 'cors' },
      {
        url: `${ORIGIN}/api/prices`,
        mode: 'cors',
        referrer: `${ORIGIN}/admin/prices/sheet`,
      },
      {
        url: `${ORIGIN}/api/admin/prices/sheet`,
        mode: 'navigate',
        referrer: `${ORIGIN}/admin/prices/sheet`,
      },
      {
        url: `${ORIGIN}/admin/prices/sheet`,
        method: 'POST',
        mode: 'navigate',
      },
      {
        url: `${ORIGIN}/_next/static/chunks/app.js`,
        method: 'POST',
        referrer: `${ORIGIN}/admin/prices/sheet`,
      },
      {
        url: 'https://other.example/admin/prices/sheet',
        mode: 'navigate',
      },
      {
        url: 'https://other.example/_next/static/chunks/app.js',
        referrer: `${ORIGIN}/admin/prices/sheet`,
      },
      {
        url: `${ORIGIN}/_next/static/chunks/app.js`,
        referrer: `${ORIGIN}/admin/prices/update`,
      },
      {
        url: `${ORIGIN}/_next/static/chunks/app.js`,
        referrer: '',
      },
      {
        url: `${ORIGIN}/_next/static/chunks/app.js`,
        referrer: 'https://other.example/admin/prices/sheet',
      },
      {
        url: `${ORIGIN}/_next/data/build1/admin/prices/sheet.json`,
        referrer: `${ORIGIN}/admin/prices/sheet`,
      },
    ];

    for (const req of cases) {
      const { respondWith } = dispatchFetch(req);
      expect(
        respondWith,
        `expected pass-through for ${req.method ?? 'GET'} ${req.url}`,
      ).not.toHaveBeenCalled();
    }
  });

  it('ignores CACHE_PRICE_SHEET messages for non-sheet or cross-origin paths', async () => {
    const { fetchMock, cacheStorage, dispatchMessage } = loadServiceWorker();

    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/update',
      assets: ['/_next/static/chunks/a.js'],
    });
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/fr/admin/prices/sheet',
      assets: [],
    });
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: 'https://evil.example/admin/prices/sheet',
      assets: [],
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await cacheStorage.keys()).toEqual([]);
  });

  it('installs assets before HTML, filters/caps assets, and records manifest', async () => {
    const extraAssets = [
      '/_next/static/chunks/extra.js',
      `${ORIGIN}/_next/static/chunks/full-origin.js`,
      'https://cdn.evil.example/_next/static/chunks/bad.js',
      '/api/prices',
      '/logo/xm-logo.png',
    ];
    for (let i = 0; i < 310; i += 1) {
      extraAssets.push(`/_next/static/chunks/bulk-${i}.js`);
    }

    const html = `<!doctype html>
      <html>
        <head>
          <link rel="stylesheet" href="/_next/static/css/sheet.css" />
          <script src='/_next/static/chunks/main.js'></script>
          <script src="https://evil.example/_next/static/chunks/x.js"></script>
          <a href="/admin/prices/update">back</a>
        </head>
        <body>sheet</body>
      </html>`;

    const { fetchMock, cacheStorage, dispatchMessage } = loadServiceWorker(
      async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === '/admin/prices/sheet') {
          return htmlResponse(html);
        }
        return new Response(`asset:${url}`, { status: 200 });
      },
    );

    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet?tab=all',
      assets: extraAssets,
    });

    // HTML fetched with required options and no query string
    expect(fetchMock.mock.calls[0]).toEqual([
      '/admin/prices/sheet',
      {
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'follow',
      },
    ]);

    const cache = await cacheStorage.open(SHEET_CACHE);
    const htmlIndex = cache.putLog.indexOf('/admin/prices/sheet');
    expect(htmlIndex).toBeGreaterThan(0);

    // Every asset put happened before the HTML put
    const assetIndices = cache.putLog
      .map((p, idx) => (p.startsWith('/_next/static/') ? idx : -1))
      .filter((idx) => idx >= 0);
    expect(assetIndices).toHaveLength(300);
    expect(Math.max(...assetIndices)).toBeLessThan(htmlIndex);

    // Manifest lists the 300 capped, valid same-origin assets
    const manifestRes = await cache.match(
      '/__price-sheet-assets/admin/prices/sheet',
    );
    expect(manifestRes).toBeDefined();
    const manifest = await manifestRes!.json();
    expect(manifest).toHaveLength(300);
    expect(manifest).toContain('/_next/static/css/sheet.css');
    expect(manifest).toContain('/_next/static/chunks/main.js');
    expect(manifest).toContain('/_next/static/chunks/extra.js');
    expect(manifest).toContain('/_next/static/chunks/full-origin.js');
    expect(manifest.every((u: string) => u.startsWith('/_next/static/'))).toBe(
      true,
    );
  });

  it('is all-or-nothing when an asset fails, leaving the previous copy intact', async () => {
    let failSecond = false;
    const { cacheStorage, warnMock, advanceTime, dispatchMessage } =
      loadServiceWorker(async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === '/admin/prices/sheet') {
          return htmlResponse(
            failSecond
              ? '<script src="/_next/static/chunks/v2-ok.js"></script><script src="/_next/static/chunks/v2-fail.js"></script>v2'
              : '<script src="/_next/static/chunks/v1.js"></script>v1',
          );
        }
        if (url === '/_next/static/chunks/v2-fail.js') {
          return new Response('missing', { status: 404 });
        }
        return new Response(`body:${url}`, { status: 200 });
      });

    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: [],
    });

    advanceTime(FIVE_MINUTES_MS);
    failSecond = true;
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: [],
    });

    expect(warnMock).toHaveBeenCalled();
    const cache = await cacheStorage.open(SHEET_CACHE);
    const cachedHtml = await (await cache.match('/admin/prices/sheet'))!.text();
    expect(cachedHtml).toContain('v1');
    expect(await cache.match('/_next/static/chunks/v1.js')).toBeDefined();
    expect(await cache.match('/_next/static/chunks/v2-ok.js')).toBeUndefined();
    expect(
      await cache.match('/_next/static/chunks/v2-fail.js'),
    ).toBeUndefined();
  });

  it('skips caching when HTML response is redirected, non-ok, or not text/html', async () => {
    let mode: 'ok' | 'redirected' | 'error' | 'json' = 'ok';
    const { cacheStorage, advanceTime, dispatchMessage } = loadServiceWorker(
      async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === '/admin/prices/sheet') {
          if (mode === 'redirected') {
            return htmlResponse('signin', { redirected: true });
          }
          if (mode === 'error') {
            return htmlResponse('err', { status: 500 });
          }
          if (mode === 'json') {
            return htmlResponse('{}', { contentType: 'application/json' });
          }
          return htmlResponse('good-html');
        }
        return new Response('ok', { status: 200 });
      },
    );

    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: [],
    });

    advanceTime(FIVE_MINUTES_MS);
    for (const bad of ['redirected', 'error', 'json'] as const) {
      mode = bad;
      await dispatchMessage({
        type: 'CACHE_PRICE_SHEET',
        path: '/admin/prices/sheet',
        assets: [],
      });
      const cache = await cacheStorage.open(SHEET_CACHE);
      const html = await (await cache.match('/admin/prices/sheet'))!.text();
      expect(html).toBe('good-html');
    }
  });

  it('serves cached sheet page and its static assets offline for all supported locales', async () => {
    let online = true;
    const { fetchMock, dispatchMessage, dispatchFetch } = loadServiceWorker(
      async (input) => {
        if (!online) {
          throw new Error('offline');
        }
        const url = typeof input === 'string' ? input : input.url;
        if (url.endsWith('/admin/prices/sheet')) {
          return htmlResponse(
            `<script src="/_next/static/chunks/sheet.js"></script>page:${url}`,
          );
        }
        return new Response('console.log("sheet")', { status: 200 });
      },
    );

    const locales = ['', '/en', '/ru', '/tk', '/ch', '/tr'];
    for (const prefix of locales) {
      await dispatchMessage({
        type: 'CACHE_PRICE_SHEET',
        path: `${prefix}/admin/prices/sheet`,
        assets: [],
      });
    }

    // Static asset was fetched only once and reused for remaining locales
    const assetFetches = fetchMock.mock.calls.filter(
      ([u]) => u === '/_next/static/chunks/sheet.js',
    );
    expect(assetFetches).toHaveLength(1);

    online = false;
    fetchMock.mockClear();

    for (const prefix of locales) {
      const nav = dispatchFetch({
        url: `${ORIGIN}${prefix}/admin/prices/sheet?filter=apple`,
        mode: 'navigate',
      });
      expect(nav.respondWith).toHaveBeenCalledTimes(1);
      const res = await nav.responsePromise!;
      expect(await res.text()).toContain(`page:${prefix}/admin/prices/sheet`);
      await nav.waitForBackground();

      const asset = dispatchFetch({
        url: `${ORIGIN}/_next/static/chunks/sheet.js`,
        mode: 'no-cors',
        referrer: `${ORIGIN}${prefix}/admin/prices/sheet?filter=apple`,
      });
      expect(asset.respondWith).toHaveBeenCalledTimes(1);
      const assetRes = await asset.responsePromise!;
      expect(await assetRes.text()).toBe('console.log("sheet")');
    }

    // Static assets were never fetched from network when cached
    const offlineAssetFetches = fetchMock.mock.calls.filter(([u]) => {
      const url = typeof u === 'string' ? u : u.url;
      return url.includes('/_next/static/');
    });
    expect(offlineAssetFetches).toHaveLength(0);
  });

  it('refreshes the cached sheet in the background after answering a navigation from cache', async () => {
    let version = 1;
    let releaseV2!: () => void;
    const v2Gate = new Promise<void>((resolve) => {
      releaseV2 = resolve;
    });

    const { cacheStorage, dispatchMessage, dispatchFetch } = loadServiceWorker(
      async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === '/admin/prices/sheet') {
          if (version === 2) {
            await v2Gate;
            return htmlResponse(
              '<script src="/_next/static/chunks/v2.js"></script>v2-html',
            );
          }
          return htmlResponse(
            '<script src="/_next/static/chunks/v1.js"></script>v1-html',
          );
        }
        return new Response(`asset:${url}`, { status: 200 });
      },
    );

    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: [],
    });

    // Deploy v2 on server, then open the page from cache
    version = 2;
    const nav1 = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });

    // Cached v1 response is returned before the background refresh finishes
    const res1 = await nav1.responsePromise!;
    expect(await res1.text()).toContain('v1-html');
    expect(nav1.waitUntil).toHaveBeenCalledTimes(1);

    releaseV2();
    await nav1.waitForBackground();

    // Background refresh replaced HTML with v2 while keeping v1.js for the open page
    const cache = await cacheStorage.open(SHEET_CACHE);
    expect(await cache.match('/_next/static/chunks/v2.js')).toBeDefined();
    expect(await cache.match('/_next/static/chunks/v1.js')).toBeDefined();

    const nav2 = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    expect(await (await nav2.responsePromise!).text()).toContain('v2-html');
    await nav2.waitForBackground();
  });

  it('still caches files the page asks for right after a refresh', async () => {
    const { fetchMock, dispatchMessage } = loadServiceWorker(async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      return htmlResponse(`html:${url}`);
    });
    const message = (assets: string[]) => ({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets,
    });
    await dispatchMessage(message([]));
    fetchMock.mockClear();

    await dispatchMessage(message(['/_next/static/chunks/lazy.js']));
    expect(fetchMock.mock.calls.map(([input]) => input)).toContain(
      '/_next/static/chunks/lazy.js',
    );

    fetchMock.mockClear();
    await dispatchMessage(message(['/_next/static/chunks/lazy.js']));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips CACHE_PRICE_SHEET within 5 minutes of a successful refresh, including in-flight navigation refresh', async () => {
    let failHtml = false;
    let releaseNavRefresh!: () => void;
    let holdNextHtml = false;
    const navGate = new Promise<void>((resolve) => {
      releaseNavRefresh = resolve;
    });

    const { fetchMock, advanceTime, dispatchMessage, dispatchFetch } =
      loadServiceWorker(async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (failHtml) {
          return htmlResponse('error', { status: 500 });
        }
        if (holdNextHtml && url === '/admin/prices/sheet') {
          holdNextHtml = false;
          await navGate;
        }
        return htmlResponse(`html:${url}`);
      });

    // Failed refresh does NOT start the 5-minute cooldown
    failHtml = true;
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Immediate retry after failure succeeds
    failHtml = false;
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Duplicate message within 5 minutes is skipped for the same path
    advanceTime(FIVE_MINUTES_MS - 1);
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Another locale path is tracked separately and still refreshes
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/en/admin/prices/sheet',
      assets: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Once 5 minutes have elapsed, the original path refreshes again
    advanceTime(1);
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // Cached navigation triggers background refresh; a CACHE_PRICE_SHEET sent
    // during the same page open (while refresh is still in flight) does not
    // download the HTML a second time
    advanceTime(FIVE_MINUTES_MS);
    fetchMock.mockClear();
    holdNextHtml = true;

    const nav = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    await nav.responsePromise!;

    const msgPromise = dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: [],
    });

    releaseNavRefresh();
    await Promise.all([nav.waitForBackground(), msgPromise]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['http://localhost:3003', 'http://127.0.0.1:3003'])(
    'uses network-first and re-fetches cached assets on dev host %s',
    async (devOrigin) => {
      let online = true;
      let assetVersion = 1;
      let htmlVersion = 1;

      const {
        cacheStorage,
        fetchMock,
        advanceTime,
        dispatchMessage,
        dispatchFetch,
      } = loadServiceWorker(
        async (input) => {
          if (!online) {
            throw new Error('dev server down');
          }
          const url = typeof input === 'string' ? input : input.url;
          if (url.endsWith('/admin/prices/sheet')) {
            return htmlResponse(
              `<script src="/_next/static/chunks/main.js"></script>dev-html-v${htmlVersion}`,
            );
          }
          if (url.includes('/_next/static/chunks/main.js')) {
            return new Response(`dev-js-v${assetVersion}`, { status: 200 });
          }
          return new Response('ok', { status: 200 });
        },
        { origin: devOrigin },
      );

      // Initial cache populate (v1)
      await dispatchMessage({
        type: 'CACHE_PRICE_SHEET',
        path: '/admin/prices/sheet',
        assets: [],
      });

      // Dev server rebuilds with the same unhashed filenames (v2)
      htmlVersion = 2;
      assetVersion = 2;

      // Online navigate is network-first (returns v2, not cached v1)
      const onlineNav = dispatchFetch({
        url: `${devOrigin}/admin/prices/sheet`,
        mode: 'navigate',
      });
      expect(await (await onlineNav.responsePromise!).text()).toContain(
        'dev-html-v2',
      );
      expect(onlineNav.waitUntil).not.toHaveBeenCalled();

      // Online static asset is network-first (returns v2, not cached v1)
      const onlineAsset = dispatchFetch({
        url: `${devOrigin}/_next/static/chunks/main.js`,
        referrer: `${devOrigin}/admin/prices/sheet`,
      });
      expect(await (await onlineAsset.responsePromise!).text()).toBe(
        'dev-js-v2',
      );

      // Offline on dev host falls back to the cached copy (v1)
      online = false;
      const offlineNav = dispatchFetch({
        url: `${devOrigin}/admin/prices/sheet`,
        mode: 'navigate',
      });
      expect(await (await offlineNav.responsePromise!).text()).toContain(
        'dev-html-v1',
      );

      const offlineAsset = dispatchFetch({
        url: `${devOrigin}/_next/static/chunks/main.js`,
        referrer: `${devOrigin}/admin/prices/sheet`,
      });
      expect(await (await offlineAsset.responsePromise!).text()).toBe(
        'dev-js-v1',
      );

      // Refresh on dev host re-fetches already-cached unhashed assets
      online = true;
      advanceTime(FIVE_MINUTES_MS);
      fetchMock.mockClear();

      await dispatchMessage({
        type: 'CACHE_PRICE_SHEET',
        path: '/admin/prices/sheet',
        assets: [],
      });

      const refetchedMain = fetchMock.mock.calls.filter(
        ([u]) => u === '/_next/static/chunks/main.js',
      );
      expect(refetchedMain).toHaveLength(1);

      const cache = await cacheStorage.open(SHEET_CACHE);
      const cachedAsset = await cache.match('/_next/static/chunks/main.js');
      expect(await cachedAsset!.text()).toBe('dev-js-v2');
    },
  );

  it('falls back to another cached locale when offline and rethrows if none cached', async () => {
    let online = true;
    const { dispatchMessage, dispatchFetch } = loadServiceWorker(
      async (input) => {
        if (!online) {
          throw new Error('network down');
        }
        const url = typeof input === 'string' ? input : input.url;
        return htmlResponse(`live:${url}`);
      },
    );

    // Offline with empty cache -> rethrows network error
    online = false;
    const emptyNav = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    await expect(emptyNav.responsePromise).rejects.toThrow('network down');

    // Cache /ru copy while online
    online = true;
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/ru/admin/prices/sheet',
      assets: [],
    });

    // Online navigation to uncached /en copy hits network
    const onlineEn = dispatchFetch({
      url: `${ORIGIN}/en/admin/prices/sheet`,
      mode: 'navigate',
    });
    expect(await (await onlineEn.responsePromise!).text()).toBe(
      `live:${ORIGIN}/en/admin/prices/sheet`,
    );

    // Offline navigation to uncached /en copy falls back to cached /ru copy
    online = false;
    const offlineEn = dispatchFetch({
      url: `${ORIGIN}/en/admin/prices/sheet`,
      mode: 'navigate',
    });
    expect(await (await offlineEn.responsePromise!).text()).toBe(
      'live:/ru/admin/prices/sheet',
    );
  });

  it('falls back to network fetch when an asset misses cache or cache throws', async () => {
    const { cacheStorage, dispatchFetch } = loadServiceWorker(async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      return new Response(`net:${url}`, { status: 200 });
    });

    // Clean cache miss on static asset falls back to network fetch
    const missAsset = dispatchFetch({
      url: `${ORIGIN}/_next/static/chunks/uncached.js`,
      referrer: `${ORIGIN}/admin/prices/sheet`,
    });
    expect(await (await missAsset.responsePromise!).text()).toBe(
      `net:${ORIGIN}/_next/static/chunks/uncached.js`,
    );

    cacheStorage.openMock.mockRejectedValue(new Error('quota error'));

    const nav = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    expect(await (await nav.responsePromise!).text()).toBe(
      `net:${ORIGIN}/admin/prices/sheet`,
    );

    const asset = dispatchFetch({
      url: `${ORIGIN}/_next/static/chunks/app.js`,
      referrer: `${ORIGIN}/admin/prices/sheet`,
    });
    expect(await (await asset.responsePromise!).text()).toBe(
      `net:${ORIGIN}/_next/static/chunks/app.js`,
    );
  });

  it('prunes unreferenced assets while preserving assets needed by any cached locale', async () => {
    let ruVersion = 1;
    const { cacheStorage, advanceTime, dispatchMessage } = loadServiceWorker(
      async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === '/ru/admin/prices/sheet') {
          if (ruVersion === 1) {
            return htmlResponse(
              '<script src="/_next/static/chunks/ru-v1.js"></script><script src="/_next/static/chunks/shared.js"></script>',
            );
          }
          if (ruVersion === 2) {
            return htmlResponse(
              '<script src="/_next/static/chunks/ru-v2.js"></script><script src="/_next/static/chunks/shared.js"></script>',
            );
          }
          return htmlResponse(
            '<script src="/_next/static/chunks/ru-v3.js"></script><script src="/_next/static/chunks/shared.js"></script>',
          );
        }
        if (url === '/en/admin/prices/sheet') {
          return htmlResponse(
            '<script src="/_next/static/chunks/en-v1.js"></script><script src="/_next/static/chunks/shared.js"></script>',
          );
        }
        return new Response(`asset:${url}`, { status: 200 });
      },
    );

    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/ru/admin/prices/sheet',
      assets: ['/_next/static/chunks/ru-extra-v1.js'],
    });
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/en/admin/prices/sheet',
      assets: [],
    });

    // Update /ru to v2: v1 stays cached as the previous build
    advanceTime(FIVE_MINUTES_MS);
    ruVersion = 2;
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/ru/admin/prices/sheet',
      assets: ['/_next/static/chunks/ru-extra-v2.js'],
    });

    const cache = await cacheStorage.open(SHEET_CACHE);
    expect(cache.pathnames()).toEqual(
      expect.arrayContaining([
        '/_next/static/chunks/ru-v1.js',
        '/_next/static/chunks/ru-extra-v1.js',
        '/_next/static/chunks/ru-v2.js',
        '/_next/static/chunks/ru-extra-v2.js',
      ]),
    );

    // Update /ru to v3: v1 assets are pruned while v2, v3, shared, and /en assets remain
    advanceTime(FIVE_MINUTES_MS);
    ruVersion = 3;
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/ru/admin/prices/sheet',
      assets: ['/_next/static/chunks/ru-extra-v3.js'],
    });

    const keys = cache.pathnames();
    expect(keys).not.toContain('/_next/static/chunks/ru-v1.js');
    expect(keys).not.toContain('/_next/static/chunks/ru-extra-v1.js');
    expect(keys).toEqual(
      expect.arrayContaining([
        '/ru/admin/prices/sheet',
        '/en/admin/prices/sheet',
        '/__price-sheet-assets/ru/admin/prices/sheet',
        '/__price-sheet-prev-assets/ru/admin/prices/sheet',
        '/__price-sheet-assets/en/admin/prices/sheet',
        '/_next/static/chunks/shared.js',
        '/_next/static/chunks/en-v1.js',
        '/_next/static/chunks/ru-v2.js',
        '/_next/static/chunks/ru-extra-v2.js',
        '/_next/static/chunks/ru-v3.js',
        '/_next/static/chunks/ru-extra-v3.js',
      ]),
    );
  });

  it('serialises concurrent CACHE_PRICE_SHEET runs', async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const { dispatchMessage } = loadServiceWorker(async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      order.push(`start:${url}`);
      if (url === '/ru/admin/prices/sheet') {
        await firstGate;
      }
      order.push(`end:${url}`);
      return htmlResponse(`html:${url}`);
    });

    const p1 = dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/ru/admin/prices/sheet',
      assets: [],
    });
    const p2 = dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/en/admin/prices/sheet',
      assets: [],
    });

    // Give microtasks a chance to start run 1; run 2 must not have started yet
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(['start:/ru/admin/prices/sheet']);

    releaseFirst();
    await Promise.all([p1, p2]);

    expect(order).toEqual([
      'start:/ru/admin/prices/sheet',
      'end:/ru/admin/prices/sheet',
      'start:/en/admin/prices/sheet',
      'end:/en/admin/prices/sheet',
    ]);
  });

  it('preserves previously cached dynamic chunks across same-deploy navigation refreshes', async () => {
    let online = true;
    const v1Html =
      '<script src="/_next/static/chunks/main-v1.js"></script>sheet-v1';

    const { cacheStorage, dispatchMessage, dispatchFetch } = loadServiceWorker(
      async (input) => {
        if (!online) {
          throw new Error('offline');
        }
        const url = typeof input === 'string' ? input : input.url;
        if (url === '/admin/prices/sheet') {
          return htmlResponse(v1Html);
        }
        return new Response(`asset:${url}`, { status: 200 });
      },
    );

    // Page posts a lazily imported chunk (not referenced in the HTML)
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: ['/_next/static/chunks/download-panel.js'],
    });

    // Online reload served from cache triggers background refresh with []
    const nav = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    await nav.responsePromise!;
    await nav.waitForBackground();

    // Lazy chunk must remain in cache and manifest
    const cache = await cacheStorage.open(SHEET_CACHE);
    expect(
      await cache.match('/_next/static/chunks/download-panel.js'),
    ).toBeDefined();
    const manifest = await (await cache.match(
      '/__price-sheet-assets/admin/prices/sheet',
    ))!.json();
    expect(manifest).toContain('/_next/static/chunks/main-v1.js');
    expect(manifest).toContain('/_next/static/chunks/download-panel.js');

    // Going offline before the page re-posts still serves the lazy chunk
    online = false;
    const offlineLazy = dispatchFetch({
      url: `${ORIGIN}/_next/static/chunks/download-panel.js`,
      referrer: `${ORIGIN}/admin/prices/sheet`,
    });
    expect(await (await offlineLazy.responsePromise!).text()).toBe(
      'asset:/_next/static/chunks/download-panel.js',
    );
  });

  it('normalizes and caps carried-over manifest assets at MAX_SHEET_ASSETS on same-deploy refresh', async () => {
    const html =
      '<script src="/_next/static/chunks/main.js"></script>sheet-capped';

    const { cacheStorage, dispatchMessage, dispatchFetch } = loadServiceWorker(
      async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === '/admin/prices/sheet') {
          return htmlResponse(html);
        }
        return new Response(`asset:${url}`, { status: 200 });
      },
    );

    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: ['/_next/static/chunks/lazy-0.js'],
    });

    // Seed manifest with an invalid URL, a full-origin URL, and >300 entries
    const cache = await cacheStorage.open(SHEET_CACHE);
    const bloatedManifest = [
      'https://evil.example/_next/static/chunks/bad.js',
      '/api/not-a-chunk',
      `${ORIGIN}/_next/static/chunks/lazy-0.js`,
    ];
    for (let i = 1; i <= 310; i += 1) {
      const assetPath = `/_next/static/chunks/lazy-${i}.js`;
      bloatedManifest.push(assetPath);
      await cache.put(assetPath, new Response(`asset:${assetPath}`));
    }
    await cache.put(
      '/__price-sheet-assets/admin/prices/sheet',
      new Response(JSON.stringify(bloatedManifest), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const nav = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    await nav.responsePromise!;
    await nav.waitForBackground();

    const manifest = await (await cache.match(
      '/__price-sheet-assets/admin/prices/sheet',
    ))!.json();
    expect(manifest).toHaveLength(300);
    expect(manifest).toContain('/_next/static/chunks/main.js');
    expect(manifest).toContain('/_next/static/chunks/lazy-0.js');
    expect(manifest.every((u: string) => u.startsWith('/_next/static/'))).toBe(
      true,
    );
  });

  it('prunes old dynamic chunks when HTML changes on a new deploy', async () => {
    let version = 1;
    const { cacheStorage, dispatchMessage, dispatchFetch } = loadServiceWorker(
      async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === '/admin/prices/sheet') {
          if (version === 1) {
            return htmlResponse(
              '<script src="/_next/static/chunks/main-v1.js"></script>sheet-v1',
            );
          }
          if (version === 2) {
            return htmlResponse(
              '<script src="/_next/static/chunks/main-v2.js"></script>sheet-v2',
            );
          }
          return htmlResponse(
            '<script src="/_next/static/chunks/main-v3.js"></script>sheet-v3',
          );
        }
        return new Response(`asset:${url}`, { status: 200 });
      },
    );

    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: ['/_next/static/chunks/download-panel-v1.js'],
    });

    // Deploy v2: v1 chunks are kept for the open page, but not added to v2's manifest
    version = 2;
    const navV2 = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    await navV2.responsePromise!;
    await navV2.waitForBackground();

    const cache = await cacheStorage.open(SHEET_CACHE);
    expect(await cache.match('/_next/static/chunks/main-v2.js')).toBeDefined();
    expect(await cache.match('/_next/static/chunks/main-v1.js')).toBeDefined();
    expect(
      await cache.match('/_next/static/chunks/download-panel-v1.js'),
    ).toBeDefined();
    const v2Manifest = await (await cache.match(
      '/__price-sheet-assets/admin/prices/sheet',
    ))!.json();
    expect(v2Manifest).toEqual(['/_next/static/chunks/main-v2.js']);

    // Deploy v3: v1 chunks are now pruned while v2 and v3 remain
    version = 3;
    const navV3 = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    await navV3.responsePromise!;
    await navV3.waitForBackground();

    expect(await cache.match('/_next/static/chunks/main-v3.js')).toBeDefined();
    expect(await cache.match('/_next/static/chunks/main-v2.js')).toBeDefined();
    expect(
      await cache.match('/_next/static/chunks/main-v1.js'),
    ).toBeUndefined();
    expect(
      await cache.match('/_next/static/chunks/download-panel-v1.js'),
    ).toBeUndefined();
  });

  it('keeps v1 chunks for an open page across deploy v2, tolerates CACHE_PRICE_SHEET for 404 v1 files, and prunes v1-only files by deploy v4', async () => {
    let version = 1;
    const {
      cacheStorage,
      warnMock,
      advanceTime,
      dispatchMessage,
      dispatchFetch,
    } = loadServiceWorker(async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url === '/admin/prices/sheet') {
        if (version === 1) {
          return htmlResponse(
            '<script src="/_next/static/chunks/main-v1.js"></script><script src="/_next/static/chunks/shared-v1-v2.js"></script>sheet-v1',
          );
        }
        if (version === 2) {
          return htmlResponse(
            '<script src="/_next/static/chunks/main-v2.js"></script><script src="/_next/static/chunks/shared-v1-v2.js"></script>sheet-v2',
          );
        }
        if (version === 3) {
          return htmlResponse(
            '<script src="/_next/static/chunks/main-v3.js"></script>sheet-v3',
          );
        }
        return htmlResponse(
          '<script src="/_next/static/chunks/main-v4.js"></script>sheet-v4',
        );
      }
      // Server only serves chunks for the current deploy; older chunks return 404
      if (version === 2 && url.includes('-v1.js')) {
        return new Response('missing', { status: 404 });
      }
      if (version === 3 && !url.includes('-v3.js')) {
        return new Response('missing', { status: 404 });
      }
      if (version === 4 && !url.includes('-v4.js')) {
        return new Response('missing', { status: 404 });
      }
      return new Response(`asset:${url}`, { status: 200 });
    });

    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: ['/_next/static/chunks/lazy-v1.js'],
    });

    // Deploy v2: navigation returns cached v1 HTML and refreshes to v2 in the background
    version = 2;
    const navV2 = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    expect(await (await navV2.responsePromise!).text()).toContain('sheet-v1');
    await navV2.waitForBackground();

    // Build B's manifest does not contain v1-only files after the deploy refresh
    const cache = await cacheStorage.open(SHEET_CACHE);
    const v2ManifestAfterNav = await (await cache.match(
      '/__price-sheet-assets/admin/prices/sheet',
    ))!.json();
    expect(v2ManifestAfterNav).not.toContain('/_next/static/chunks/main-v1.js');
    expect(v2ManifestAfterNav).not.toContain('/_next/static/chunks/lazy-v1.js');

    // Open v1 page can still fetch both its main and lazy chunks from cache
    const mainV1 = dispatchFetch({
      url: `${ORIGIN}/_next/static/chunks/main-v1.js`,
      referrer: `${ORIGIN}/admin/prices/sheet`,
    });
    expect(await (await mainV1.responsePromise!).text()).toBe(
      'asset:/_next/static/chunks/main-v1.js',
    );
    const lazyV1 = dispatchFetch({
      url: `${ORIGIN}/_next/static/chunks/lazy-v1.js`,
      referrer: `${ORIGIN}/admin/prices/sheet`,
    });
    expect(await (await lazyV1.responsePromise!).text()).toBe(
      'asset:/_next/static/chunks/lazy-v1.js',
    );

    // Open v1 page sends CACHE_PRICE_SHEET listing v1 files while server returns 404 for them
    warnMock.mockClear();
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: [
        '/_next/static/chunks/main-v1.js',
        '/_next/static/chunks/lazy-v1.js',
      ],
    });
    expect(warnMock).not.toHaveBeenCalled();

    // Same-HTML refresh after TTL leaves the previous-build key untouched
    advanceTime(FIVE_MINUTES_MS);
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: [],
    });
    expect(warnMock).not.toHaveBeenCalled();

    const prevAssets = await (await cache.match(
      '/__price-sheet-prev-assets/admin/prices/sheet',
    ))!.json();
    expect(prevAssets).toEqual(
      expect.arrayContaining([
        '/_next/static/chunks/main-v1.js',
        '/_next/static/chunks/lazy-v1.js',
      ]),
    );

    // Deploy v3: v2 chunks remain cached
    version = 3;
    warnMock.mockClear();
    const navV3 = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    expect(await (await navV3.responsePromise!).text()).toContain('sheet-v2');
    await navV3.waitForBackground();

    expect(await cache.match('/_next/static/chunks/main-v3.js')).toBeDefined();
    expect(await cache.match('/_next/static/chunks/main-v2.js')).toBeDefined();
    expect(
      await cache.match('/_next/static/chunks/shared-v1-v2.js'),
    ).toBeDefined();

    // Deploy v4 with no v1 page open: v1-only files are gone while v3 and v4 remain
    version = 4;
    const navV4 = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    expect(await (await navV4.responsePromise!).text()).toContain('sheet-v3');
    await navV4.waitForBackground();

    expect(await cache.match('/_next/static/chunks/main-v4.js')).toBeDefined();
    expect(await cache.match('/_next/static/chunks/main-v3.js')).toBeDefined();
    expect(
      await cache.match('/_next/static/chunks/main-v1.js'),
    ).toBeUndefined();
    expect(
      await cache.match('/_next/static/chunks/lazy-v1.js'),
    ).toBeUndefined();
  });

  it('keeps a shared lazy chunk across v1 -> v2 -> v3 when v2 posts it and server returns 404 on v3', async () => {
    let version = 1;
    const { warnMock, dispatchMessage, dispatchFetch } = loadServiceWorker(
      async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === '/admin/prices/sheet') {
          if (version === 1) {
            return htmlResponse(
              '<script src="/_next/static/chunks/main-v1.js"></script>sheet-v1',
            );
          }
          if (version === 2) {
            return htmlResponse(
              '<script src="/_next/static/chunks/main-v2.js"></script>sheet-v2',
            );
          }
          return htmlResponse(
            '<script src="/_next/static/chunks/main-v3.js"></script>sheet-v3',
          );
        }
        if (version === 3 && !url.includes('-v3.js')) {
          return new Response('missing', { status: 404 });
        }
        return new Response(`asset:${url}`, { status: 200 });
      },
    );

    // v1 posts lazy chunk shared.js
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: ['/_next/static/chunks/shared.js'],
    });

    // v2 is deployed and navigated
    version = 2;
    const navV2 = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    await navV2.responsePromise!;
    await navV2.waitForBackground();

    // v2 page posts shared.js (same hash as in v1)
    warnMock.mockClear();
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: ['/_next/static/chunks/shared.js'],
    });
    expect(warnMock).not.toHaveBeenCalled();

    // v3 is deployed and navigated; server now returns 404 for shared.js
    version = 3;
    const navV3 = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    expect(await (await navV3.responsePromise!).text()).toContain('sheet-v2');
    await navV3.waitForBackground();

    // Open v2 page must still get shared.js from cache
    const sharedRes = dispatchFetch({
      url: `${ORIGIN}/_next/static/chunks/shared.js`,
      referrer: `${ORIGIN}/admin/prices/sheet`,
    });
    expect(await (await sharedRes.responsePromise!).text()).toBe(
      'asset:/_next/static/chunks/shared.js',
    );
  });

  it('succeeds when CACHE_PRICE_SHEET lists v1 files directly on deploy v2 while server returns 404 for them', async () => {
    let version = 1;
    const { cacheStorage, warnMock, advanceTime, dispatchMessage } =
      loadServiceWorker(async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === '/admin/prices/sheet') {
          return htmlResponse(
            version === 1
              ? '<script src="/_next/static/chunks/main-v1.js"></script>sheet-v1'
              : '<script src="/_next/static/chunks/main-v2.js"></script>sheet-v2',
          );
        }
        if (version === 2 && url.includes('-v1.js')) {
          return new Response('missing', { status: 404 });
        }
        return new Response(`asset:${url}`, { status: 200 });
      });

    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: ['/_next/static/chunks/lazy-v1.js'],
    });

    advanceTime(FIVE_MINUTES_MS);
    version = 2;
    warnMock.mockClear();
    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: [
        '/_next/static/chunks/main-v1.js',
        '/_next/static/chunks/lazy-v1.js',
      ],
    });

    expect(warnMock).not.toHaveBeenCalled();
    const cache = await cacheStorage.open(SHEET_CACHE);
    expect(await (await cache.match('/admin/prices/sheet'))!.text()).toContain(
      'sheet-v2',
    );
    expect(await cache.match('/_next/static/chunks/main-v2.js')).toBeDefined();
    expect(await cache.match('/_next/static/chunks/main-v1.js')).toBeDefined();
    expect(await cache.match('/_next/static/chunks/lazy-v1.js')).toBeDefined();
  });

  it('leaves the previous build and current copy intact when a later deploy refresh fails', async () => {
    let version = 1;
    const { cacheStorage, warnMock, dispatchMessage, dispatchFetch } =
      loadServiceWorker(async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url === '/admin/prices/sheet') {
          if (version === 1) {
            return htmlResponse(
              '<script src="/_next/static/chunks/main-v1.js"></script>sheet-v1',
            );
          }
          if (version === 2) {
            return htmlResponse(
              '<script src="/_next/static/chunks/main-v2.js"></script>sheet-v2',
            );
          }
          return htmlResponse(
            '<script src="/_next/static/chunks/main-v3.js"></script>sheet-v3',
          );
        }
        if (url === '/_next/static/chunks/main-v3.js') {
          return new Response('broken', { status: 500 });
        }
        return new Response(`asset:${url}`, { status: 200 });
      });

    await dispatchMessage({
      type: 'CACHE_PRICE_SHEET',
      path: '/admin/prices/sheet',
      assets: ['/_next/static/chunks/lazy-v1.js'],
    });

    version = 2;
    const navV2 = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    await navV2.responsePromise!;
    await navV2.waitForBackground();

    version = 3;
    warnMock.mockClear();
    const navV3 = dispatchFetch({
      url: `${ORIGIN}/admin/prices/sheet`,
      mode: 'navigate',
    });
    expect(await (await navV3.responsePromise!).text()).toContain('sheet-v2');
    await navV3.waitForBackground();

    expect(warnMock).toHaveBeenCalled();
    const cache = await cacheStorage.open(SHEET_CACHE);
    expect(await (await cache.match('/admin/prices/sheet'))!.text()).toContain(
      'sheet-v2',
    );
    expect(await cache.match('/_next/static/chunks/main-v2.js')).toBeDefined();
    expect(await cache.match('/_next/static/chunks/main-v1.js')).toBeDefined();
    expect(await cache.match('/_next/static/chunks/lazy-v1.js')).toBeDefined();
    expect(
      await cache.match('/_next/static/chunks/main-v3.js'),
    ).toBeUndefined();
  });
});
