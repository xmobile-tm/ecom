/**
 * Page-load timing for the browser tracker (`client.ts`): what one full page
 * load collects, and how its page type, site and app start are worked out.
 * `client.ts` decides when a load starts and ends and sends the result.
 */
import type { EventProps } from '@/lib/analytics/events';
import {
  type LoadSite,
  MAX_LOAD_MS,
  type PageType,
} from '@/lib/analytics/loadTimes';
import { X_MOBILE_RELAY_DOMAIN } from '@/pages/lib/constants';

/**
 * Next route pattern → page type, for every storefront page in `src/pages`
 * (a unit test checks that none is missing). Staff pages aren't tracked.
 */
export const ROUTE_PAGE_TYPES: Readonly<Record<string, PageType>> = {
  '/': 'home',
  '/category': 'category',
  '/category/[slug]': 'category',
  '/product-category/[categorySlug]': 'category',
  // The search results and "all products" listing, not a single product.
  '/product': 'category',
  '/product/[slug]': 'product',
  '/sale': 'sale',
  '/second-hand': 'secondHand',
  '/second-hand/[slug]': 'secondHand',
  '/cart': 'cart',
  '/cart/checkout': 'checkout',
  '/cart/checkout/success': 'checkout',
  '/favorites': 'favorites',
  '/orders': 'orders',
  '/orders/[id]': 'orders',
  '/user': 'account',
  '/user/signin': 'account',
  '/user/signup': 'account',
  '/chat': 'chat',
  '/app': 'other',
  '/support': 'other',
  '/privacy-policy': 'other',
  '/oauth/authorize': 'other',
  '/404': 'other',
  '/_error': 'other',
};

export function pageTypeOf(route: string | undefined): PageType {
  return route != null &&
    Object.prototype.hasOwnProperty.call(ROUTE_PAGE_TYPES, route)
    ? ROUTE_PAGE_TYPES[route]
    : 'other';
}

export function siteOf(hostname: string): LoadSite {
  return hostname.toLowerCase().replace(/^www\./, '') === X_MOBILE_RELAY_DOMAIN
    ? 'relay'
    : 'main';
}

/** Whole ms, at most `MAX_LOAD_MS`; undefined when it isn't a duration. */
export function toLoadMs(value: unknown): number | undefined {
  if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
    return undefined;
  }
  return Math.min(Math.round(value), MAX_LOAD_MS);
}

/**
 * Server response time, computed as web-vitals does. Its own TTFB metric only
 * arrives after the `load` event, which on a slow connection is often later
 * than the first tap that ends the measurement.
 */
function readTtfb(): number | undefined {
  try {
    const entry = performance.getEntriesByType('navigation')[0] as
      | (PerformanceNavigationTiming & { activationStart?: number })
      | undefined;
    // 0: the browser doesn't tell.
    if (!entry || !(entry.responseStart > 0)) return undefined;
    // A prerendered page had its response before the visitor opened it.
    return toLoadMs(
      Math.max(entry.responseStart - (entry.activationStart ?? 0), 0),
    );
  } catch {
    return undefined;
  }
}

/**
 * Whether the page was hidden before `time` (ms into the load). web-vitals
 * leaves such paints out, but only knows of hiding since it started: when the
 * visitor leaves while the page is still blank and returns minutes later, it
 * reports the time away as load time. Browsers that don't keep these entries
 * (Safari, Chrome before 115) can't tell.
 */
function wasHiddenBefore(time: number): boolean {
  try {
    const [load] = performance.getEntriesByType('navigation') as Array<
      PerformanceEntry & { activationStart?: number }
    >;
    // A prerendered page is hidden until it's opened, and timed from then.
    if ((load?.activationStart ?? 0) > 0) return false;
    return performance
      .getEntriesByType('visibility-state')
      .some((entry) => entry.name === 'hidden' && entry.startTime < time);
  } catch {
    return false;
  }
}

/** sessionStorage key holding the last app start used for a page load. */
export const APP_START_STORAGE_KEY = 'xa_app_start';

/**
 * When the mobile app's process started (epoch ms), if this is the first page
 * load since. The app may set the value again on later loads in the same
 * WebView, where it would measure browsing, not starting; so each value is
 * handed out once.
 */
export function takeAppStartedAt(): number | undefined {
  // eslint-disable-next-line no-underscore-dangle
  const startedAt = (
    window as Window & { __XMOBILE_APP_STARTED_AT__?: unknown }
  ).__XMOBILE_APP_STARTED_AT__;
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)) {
    return undefined;
  }
  try {
    const key = String(startedAt);
    if (window.sessionStorage.getItem(APP_START_STORAGE_KEY) === key) {
      return undefined;
    }
    window.sessionStorage.setItem(APP_START_STORAGE_KEY, key);
  } catch {
    // Storage blocked: rely on the app setting it for the first load only.
  }
  return startedAt;
}

/**
 * From the start of the app's process to first content. Out of range means
 * the process was started long before anyone opened the app (a push message
 * does that), so the value is dropped rather than clamped.
 */
export function appStartMs(
  startedAt: number | undefined,
  fcp: number,
): number | undefined {
  if (startedAt == null) return undefined;
  try {
    // Safari before 15 has no `timeOrigin`.
    const origin =
      performance.timeOrigin || performance.timing?.navigationStart;
    const ms = Math.round(origin + fcp - startedAt);
    return ms > 0 && ms <= MAX_LOAD_MS ? ms : undefined;
  } catch {
    return undefined;
  }
}

/** The parts of a web-vitals metric used here. */
export interface LoadMetric {
  name: string;
  value: number;
  navigationType?: string;
}

export interface PageLoad {
  /** Takes a web-vitals metric; the load ends once LCP is known. */
  report(metric: LoadMetric): void;
  /** Ends the load with what's known: the page is being left or hidden. */
  end(): void;
}

/**
 * A load reported later than this is dropped. The server doesn't believe older
 * times (CLIENT_TS_MAX_AGE_MS in server/ingest.ts) and would move the load
 * forward, maybe into a day the visitor wasn't here.
 */
const MAX_REPORT_DELAY_MS = 60 * 60 * 1000;

/**
 * Collects the timings of one full page load and calls `onDone` at most once,
 * with the event and when its first content was reported (epoch ms): that's
 * at the paint, or once the app has started if it painted earlier. A load
 * without a first content time (opened in a background tab, or left before),
 * or left untouched for over an hour, is dropped.
 */
export function createPageLoad(
  context: Pick<EventProps<'page_load'>, 'page' | 'site' | 'device'> & {
    appStartedAt?: number;
  },
  onDone: (props: EventProps<'page_load'>, loadedAt: number) => void,
): PageLoad {
  const { appStartedAt, ...page } = context;
  let ended = false;
  let fcp: number | undefined;
  let lcp: number | undefined;
  let loadedAt = 0;

  const end = () => {
    if (ended) return;
    ended = true;
    if (fcp == null || Date.now() - loadedAt > MAX_REPORT_DELAY_MS) return;
    const props: EventProps<'page_load'> = { ...page, fcp };
    const ttfb = readTtfb();
    const appStart = appStartMs(appStartedAt, fcp);
    if (ttfb != null) props.ttfb = ttfb;
    if (lcp != null) props.lcp = lcp;
    if (appStart != null) props.appStart = appStart;
    onDone(props, loadedAt);
  };

  return {
    end,
    report({ name, value, navigationType }) {
      // web-vitals reports again after a back/forward-cache restore, which
      // isn't a load.
      if (ended || navigationType === 'back-forward-cache') return;
      const ms = toLoadMs(value);
      if (ms == null || wasHiddenBefore(value)) return;
      if (name === 'FCP') {
        fcp = ms;
        loadedAt = Date.now();
      } else if (name === 'LCP') {
        lcp = ms;
      }
      // A tap can finalize LCP just before the browser hands over FCP.
      if (fcp != null && lcp != null) end();
    },
  };
}
