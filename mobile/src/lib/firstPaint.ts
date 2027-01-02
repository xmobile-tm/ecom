/**
 * Reports the page's first contentful paint to the native WebView so the
 * splash logo can hide as soon as the page is visible rather than waiting for
 * the full `load` event.
 *
 * Guarded by a window flag because WebAppScreen re-injects cookieInjectionJS
 * into the live document whenever cookies or locale change.
 */
export const FIRST_PAINT_JS = `(function() {
  try {
    if (window.__XMOBILE_FIRST_PAINT_OBSERVED__) return;
    if (window.top !== window) return;
    var loc = window.location;
    if (!loc || (loc.protocol !== 'http:' && loc.protocol !== 'https:')) return;
    var Observer =
      window.PerformanceObserver ||
      (typeof PerformanceObserver !== 'undefined' ? PerformanceObserver : null);
    if (typeof Observer !== 'function') return;
    window.__XMOBILE_FIRST_PAINT_OBSERVED__ = 1;
    var posted = false;
    var observer = new Observer(function(list, obs) {
      if (posted) return;
      var entries =
        list && typeof list.getEntries === 'function' ? list.getEntries() : [];
      for (var i = 0; i < entries.length; i += 1) {
        if (entries[i] && entries[i].name === 'first-contentful-paint') {
          posted = true;
          try {
            (obs || observer).disconnect();
          } catch (e) {}
          var rn = window.ReactNativeWebView;
          if (rn && typeof rn.postMessage === 'function') {
            rn.postMessage(
              JSON.stringify({
                type: 'FIRST_PAINT',
                payload: { origin: loc.origin }
              })
            );
          }
          return;
        }
      }
    });
    observer.observe({ type: 'paint', buffered: true });
  } catch (e) {}
})();`;

/**
 * True only when a FIRST_PAINT payload comes from the origin currently loaded
 * in the WebView. Avoids the URL class, which is incomplete in React Native.
 */
export function isFirstPaintOf(payload: unknown, baseUrl: string): boolean {
  if (!payload || typeof payload !== 'object') {
    return false;
  }
  const { origin } = payload as { origin?: unknown };
  if (typeof origin !== 'string' || !origin) {
    return false;
  }
  const expected = baseUrl.replace(/\/$/, '');
  return expected.length > 0 && origin === expected;
}
