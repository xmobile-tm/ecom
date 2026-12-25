// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type ClientModule = typeof import('@/lib/analytics/client');

let analytics: ClientModule;
let beacon: ReturnType<typeof vi.fn>;

async function blobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') return blob.text();
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob);
  });
}

async function sentViews() {
  analytics.flush();
  const payloads = await Promise.all(
    beacon.mock.calls.map(async ([, blob]) => JSON.parse(await blobText(blob))),
  );
  return payloads
    .flatMap((payload) => payload.events)
    .filter((event: { name: string }) => event.name === 'product_view')
    .map((event: { props: unknown }) => event.props);
}

/** A Next-router stand-in: navigate() starts a new page view. */
function fakeRouter() {
  const handlers = new Map<string, Set<(...args: any[]) => void>>();
  return {
    locale: 'ru',
    events: {
      on(event: string, handler: (...args: any[]) => void) {
        if (!handlers.has(event)) handlers.set(event, new Set());
        handlers.get(event)!.add(handler);
      },
      off(event: string, handler: (...args: any[]) => void) {
        handlers.get(event)?.delete(handler);
      },
    },
    navigate(url: string) {
      handlers.get('routeChangeStart')?.forEach((h) => h(url, {}));
      handlers.get('routeChangeComplete')?.forEach((h) => h(url, {}));
    },
  };
}

beforeEach(async () => {
  vi.resetModules();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  beacon = vi.fn().mockReturnValue(true);
  Object.defineProperty(window.navigator, 'sendBeacon', {
    configurable: true,
    writable: true,
    value: beacon,
  });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  analytics = await import('@/lib/analytics/client');
});

afterEach(() => {
  analytics.flush();
  vi.unstubAllGlobals();
});

describe('markProductViewSource (issue #533)', () => {
  it("tags the next view of that product with source 'feed'", async () => {
    analytics.markProductViewSource('p1', 'feed');
    analytics.trackEntityView('product_view', 'p1');

    expect(await sentViews()).toEqual([{ productId: 'p1', source: 'feed' }]);
  });

  it('tags it once: a later view of the same product is untagged', async () => {
    const router = fakeRouter();
    analytics.initAnalytics(router);
    analytics.markProductViewSource('p1', 'feed');
    analytics.trackEntityView('product_view', 'p1');
    router.navigate('/product/p2');
    analytics.trackEntityView('product_view', 'p2');
    router.navigate('/product/p1');
    analytics.trackEntityView('product_view', 'p1');

    expect(await sentViews()).toEqual([
      { productId: 'p1', source: 'feed' },
      { productId: 'p2' },
      { productId: 'p1' },
    ]);
  });

  it('does not tag a different product, and the mark is dropped', async () => {
    const router = fakeRouter();
    analytics.initAnalytics(router);
    analytics.markProductViewSource('p1', 'feed');
    analytics.trackEntityView('product_view', 'p2');
    router.navigate('/product/p1');
    analytics.trackEntityView('product_view', 'p1');

    expect(await sentViews()).toEqual([
      { productId: 'p2' },
      { productId: 'p1' },
    ]);
  });

  it('leaves category views alone', async () => {
    analytics.markProductViewSource('p1', 'feed');
    analytics.trackEntityView('category_view', 'c1');
    analytics.trackEntityView('product_view', 'p1');

    expect(await sentViews()).toEqual([{ productId: 'p1', source: 'feed' }]);
  });
});
