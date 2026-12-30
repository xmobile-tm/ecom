import type { Page, Request } from '@playwright/test';

export interface WireEvent {
  name: string;
  props: Record<string, unknown>;
  ts: number;
}

export interface EventsPayload {
  platform: 'WEB' | 'APP';
  locale: string;
  sentAt: number;
  events: WireEvent[];
}

export interface BeaconLog {
  /** Number of POST /api/events requests seen on the network. */
  requests: () => number;
  /** Bodies of those requests, in order. */
  payloads: () => Promise<EventsPayload[]>;
}

/**
 * Observes POST /api/events. Playwright doesn't expose the body of a
 * `sendBeacon` Blob, so an init script records what the page hands to
 * sendBeacon / fetch (and still sends it), while the network listener proves
 * the request actually went out.
 */
export async function watchBeacons(page: Page): Promise<BeaconLog> {
  await page.addInitScript(() => {
    const w = window as any;
    w.xaBeaconBodies = [];
    const isEvents = (url: unknown) =>
      new URL(String(url), window.location.href).pathname === '/api/events';
    const originalBeacon = navigator.sendBeacon?.bind(navigator);
    if (originalBeacon) {
      navigator.sendBeacon = (url, data) => {
        if (isEvents(url) && data instanceof Blob) {
          const slot = w.xaBeaconBodies.length;
          w.xaBeaconBodies.push(null);
          data.text().then((text: string) => {
            w.xaBeaconBodies[slot] = text;
          });
        }
        return originalBeacon(url, data);
      };
    }
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (isEvents(input) && typeof init?.body === 'string') {
        w.xaBeaconBodies.push(init.body);
      }
      return originalFetch(input, init);
    };
  });
  let requests = 0;
  page.on('request', (request: Request) => {
    if (
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/api/events'
    ) {
      requests += 1;
    }
  });
  return {
    requests: () => requests,
    payloads: async () =>
      (
        (await page.evaluate(() => (window as any).xaBeaconBodies)) as (
          | string
          | null
        )[]
      )
        .filter((body): body is string => body != null)
        .map((body) => JSON.parse(body)),
  };
}

/** What the tracker does when the tab is backgrounded. */
export async function hidePage(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

/** A real client-side navigation through the Next router. */
export async function routerPush(page: Page, url: string) {
  await page.evaluate(
    (target) => (window as any).next.router.push(target),
    url,
  );
}
