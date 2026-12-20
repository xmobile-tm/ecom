// Pure helpers behind lib/crashlytics.ts. Nothing here touches the native
// module, so it runs under jest as is.

export type WebErrorReport = {
  kind: 'error' | 'unhandledrejection';
  message: string;
  stack: string;
  source: string;
  line: number;
  column: number;
  page: string;
};

const MAX_MESSAGE_LENGTH = 300;
const MAX_STACK_LENGTH = 4000;
const MAX_GROUP_LENGTH = 80;

// "Script error." is all a page learns about an error thrown by a script from
// another origin; the ResizeObserver one is a benign browser notice. Neither
// tells us anything we could fix.
const IGNORED_WEB_MESSAGES = [/^script error\.?$/i, /resizeobserver loop/i];

/** Drops the query string and fragment: they can carry search terms or tokens. */
export function stripQuery(url: string): string {
  return url.replace(/[?#].*$/, '');
}

function text(value: unknown, max: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().slice(0, max);
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Checks a WEB_ERROR bridge payload. It comes from the page, so every field
 * is treated as untrusted and cut to size.
 */
export function parseWebErrorPayload(payload: unknown): WebErrorReport | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const raw = payload as Record<string, unknown>;
  const message = text(raw.message, MAX_MESSAGE_LENGTH);
  if (!message) {
    return null;
  }
  return {
    kind: raw.kind === 'unhandledrejection' ? 'unhandledrejection' : 'error',
    message,
    stack: text(raw.stack, MAX_STACK_LENGTH),
    source: stripQuery(text(raw.source, MAX_MESSAGE_LENGTH)),
    line: count(raw.line),
    column: count(raw.column),
    page: stripQuery(text(raw.page, MAX_MESSAGE_LENGTH)),
  };
}

export function isIgnoredWebError(report: WebErrorReport): boolean {
  return IGNORED_WEB_MESSAGES.some(pattern => pattern.test(report.message));
}

/**
 * The name Crashlytics groups a web error under. Numbers and long hex runs are
 * folded so "Loading chunk 812 failed" and "Loading chunk 97 failed" land in
 * one issue rather than one per chunk.
 */
export function webErrorGroup(report: WebErrorReport): string {
  const folded = report.message
    .replace(/[0-9a-f]{8,}/gi, 'X')
    .replace(/\d+/g, 'N')
    .replace(/\s+/g, ' ');
  return `WebError: ${folded}`.slice(0, MAX_GROUP_LENGTH);
}

/**
 * Lets through at most `limit` distinct keys. Crashlytics keeps only the last
 * eight non-fatal events of a session, so a page that throws in a loop must
 * not push out the renderer crash that came before it.
 */
export function createReportBudget(limit: number) {
  const seen = new Set<string>();
  return {
    take(key: string): boolean {
      if (seen.has(key) || seen.size >= limit) {
        return false;
      }
      seen.add(key);
      return true;
    },
  };
}

/**
 * Counts events in a sliding window. `allow()` is false once `limit` have
 * happened within `windowMs`: a page that kills the renderer every time it
 * loads would otherwise reload forever.
 */
export function createCrashLoopGuard(
  limit: number,
  windowMs: number,
  now: () => number = Date.now,
) {
  let times: number[] = [];
  return {
    allow(): boolean {
      const t = now();
      times = times.filter(at => t - at < windowMs);
      times.push(t);
      return times.length <= limit;
    },
  };
}

/**
 * Injected at the start of every document. Forwards uncaught errors and
 * unhandled promise rejections to the app as WEB_ERROR messages. ES5 only:
 * old Android System WebViews run it too. The flag keeps a re-injection
 * (cookieInjectionJS runs again whenever it changes) from adding a second pair
 * of listeners; the cap bounds one page's traffic over the bridge.
 */
export const WEB_ERROR_HOOK_JS = `
  (function () {
    if (window.__xmobileErrorHook) { return; }
    window.__xmobileErrorHook = true;
    var sent = 0;
    function page() {
      return location.protocol + '//' + location.host + location.pathname;
    }
    function post(payload) {
      if (sent >= 10 || !window.ReactNativeWebView) { return; }
      sent += 1;
      try {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'WEB_ERROR', payload: payload }));
      } catch (e) {}
    }
    window.addEventListener('error', function (event) {
      if (!event || !event.message) { return; }
      post({
        kind: 'error',
        message: String(event.message),
        stack: event.error && event.error.stack ? String(event.error.stack) : '',
        source: event.filename || '',
        line: event.lineno || 0,
        column: event.colno || 0,
        page: page()
      });
    });
    window.addEventListener('unhandledrejection', function (event) {
      var reason = event ? event.reason : undefined;
      var message = typeof reason === 'string'
        ? reason
        : reason && reason.message
          ? String(reason.message)
          : Object.prototype.toString.call(reason);
      post({
        kind: 'unhandledrejection',
        message: message,
        stack: reason && reason.stack ? String(reason.stack) : '',
        page: page()
      });
    });
  })();
`;
