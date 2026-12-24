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

/**
 * Drops the query and fragment of a URL inside text, keeping a stack frame's
 * :line:col. A URL is a word, up to a space, bracket or quote, with a `/` in
 * it: absolute, relative (`/api/search?q=…`), `blob:` or `webpack://`. A
 * `?key=value` goes too, bare or after a word. A `?` or `#` in plain words stays: "Why?", "React
 * error #418", "Unexpected token '?'".
 */
function dropUrlQueries(value: string): string {
  return value.replace(
    /(^|[\s()'"])([^\s?#()'"]*)([?#][^\s)'"]*?)((?::\d+){0,2})(?=[\s)'"]|$)/g,
    (match, lead: string, path: string, query: string, position: string) =>
      // The whole word counts: in `x?https://a/b?token=1` the `/` and the
      // `=` only come after the first `?`.
      `${path}${query}`.includes('/') || query.includes('=')
        ? `${lead}${path}${position}`
        : match,
  );
}

/**
 * Masks what an error message or stack can leak: query strings and fragments
 * of URLs in the text, email addresses, and long token-like runs (JWTs,
 * API keys). A token is an unbroken alphanumeric run with digits and
 * letters, so webpack chunk names, split by `_` and `-`, stay readable.
 * Phone numbers are runs of 8 to 15 digits, spaces or dashes between them
 * allowed, with an optional `+`. A run right after `:`, `/`, `.` or `-` is part
 * of a path, line:column or version and stays.
 *
 * Every pattern only tries a match where a word or run starts (the leading
 * group): tried at every character, a long run of letters cost quadratic
 * time. Callers still cut long input first: see clip().
 */
export function redact(value: string): string {
  return dropUrlQueries(value)
    .replace(/(^|[^\w.+-])[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '$1[email]')
    .replace(
      /(^|[^A-Za-z0-9])(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{32,}(\.[\w-]{8,}){0,2}/g,
      '$1[token]',
    )
    .replace(/(^|[^\w.:/+-])\+?\d(?:[\s-]?\d){7,14}(?!\w)/g, '$1[phone]');
}

const WORD_CHAR = /[\w.+@-]/;

/**
 * Redacts at most `max` characters. The input is cut before redact() runs, so
 * a huge string from the page stays cheap. Twice `max` is kept so text that
 * redaction shortens still fills `max`. When the cut splits a token or email,
 * the piece before the cut no longer looks like one, so the whole word goes.
 */
function clip(value: string, max: number): string {
  let end = value.length;
  if (end > max * 2) {
    end = max * 2;
    let start = end;
    while (start > 0 && WORD_CHAR.test(value[start - 1])) start -= 1;
    let stop = end;
    while (stop < value.length && WORD_CHAR.test(value[stop])) stop += 1;
    const word = value.slice(start, stop);
    if (redact(word) !== word) end = start;
  }
  return redact(value.slice(0, end)).slice(0, max);
}

/**
 * A page for the breadcrumb log. Our own pages keep their path (slugs and
 * order ids, nothing secret) with the query dropped and tokens masked; an
 * outside site opened in the WebView is reduced to its origin, without any
 * `user:password@` (the last `@` ends it, as in a browser).
 */
export function pageForLog(url: string, ours: boolean): string {
  if (!ours) {
    const origin = url.match(
      /^([a-z][a-z0-9+.-]*:\/\/)(?:[^/?#\\]*@)?([^/?#\\]*)/i,
    );
    return `external ${origin ? origin[1] + origin[2] : '?'}`;
  }
  return clip(stripQuery(url), MAX_MESSAGE_LENGTH);
}

function text(value: unknown, max: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  return clip(value.trim(), max);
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
