/* eslint-disable no-continue, no-restricted-syntax */
const NEXT_STATIC_PREFIX = '/_next/static/';

function waitForWindowLoad(): Promise<void> {
  if (typeof document !== 'undefined' && document.readyState === 'complete') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    window.addEventListener('load', () => resolve(), { once: true });
  });
}

function collectStaticAssets(origin: string): string[] {
  if (
    typeof performance === 'undefined' ||
    typeof performance.getEntriesByType !== 'function'
  ) {
    return [];
  }

  const assets = new Set<string>();
  const entries = performance.getEntriesByType('resource');
  for (const entry of entries) {
    if (typeof entry.name !== 'string' || entry.name === '') continue;
    try {
      const url = new URL(entry.name, origin);
      if (
        url.origin === origin &&
        url.pathname.startsWith(NEXT_STATIC_PREFIX)
      ) {
        assets.add(url.pathname + url.search);
      }
    } catch {
      // Ignore malformed resource URLs.
    }
  }
  return Array.from(assets);
}

/**
 * Asks the active service worker to cache this page's HTML and its loaded
 * static bundles so the sheet can reopen offline. Never throws.
 */
export async function keepOfflineCopy(): Promise<void> {
  try {
    if (
      typeof window === 'undefined' ||
      typeof navigator === 'undefined' ||
      !('serviceWorker' in navigator) ||
      navigator.serviceWorker == null
    ) {
      return;
    }

    await waitForWindowLoad();

    const reg = await navigator.serviceWorker.ready;
    if (!reg?.active) return;

    reg.active.postMessage({
      type: 'CACHE_PRICE_SHEET',
      path: window.location.pathname,
      assets: collectStaticAssets(window.location.origin),
    });
  } catch {
    // Best-effort caching; failures must not affect the sheet.
  }
}
