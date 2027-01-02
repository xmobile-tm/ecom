import {
  getCrashlytics,
  log,
  recordError,
  setAttributes,
  setUserId,
} from '@react-native-firebase/crashlytics';
import {
  createReportBudget,
  isIgnoredWebError,
  pageForLog,
  parseWebErrorPayload,
  webErrorGroup,
} from './crashReport';
import { classifyWebViewError, WebViewErrorDetail } from './webviewErrors';

// Every call is wrapped: crash reporting must never be the thing that breaks
// a screen. In debug builds firebase.json turns collection off, so these
// calls do nothing there.

const webErrorBudget = createReportBudget(5);

function attempt(action: () => unknown): void {
  try {
    const result = action();
    if (result instanceof Promise) {
      result.catch(() => undefined);
    }
  } catch {
    // Reporting is best-effort.
  }
}

function toError(value: unknown): Error {
  if (value instanceof Error) {
    return value;
  }
  return new Error(typeof value === 'string' ? value : String(value));
}

/** A line in the log attached to the next crash or non-fatal report. */
export function breadcrumb(message: string): void {
  attempt(() => log(getCrashlytics(), message));
}

/** The internal user id, or null after sign-out. Never a name or a phone. */
export function setCrashUser(userId: string | null): void {
  attempt(() => setUserId(getCrashlytics(), userId ?? ''));
}

export function setCrashKeys(keys: Record<string, string>): void {
  attempt(() => setAttributes(getCrashlytics(), keys));
}

/**
 * A non-fatal report. `group` names the issue it is filed under; without it
 * Crashlytics groups by the error's own stack.
 */
export function reportError(error: unknown, group?: string): void {
  attempt(() => recordError(getCrashlytics(), toError(error), group));
}

export function reportWebError(payload: unknown): void {
  const report = parseWebErrorPayload(payload);
  if (!report || isIgnoredWebError(report)) {
    return;
  }
  const group = webErrorGroup(report);
  if (!webErrorBudget.take(group)) {
    return;
  }
  breadcrumb(
    `web ${report.kind} on ${report.page}` +
      (report.source
        ? ` at ${report.source}:${report.line}:${report.column}`
        : ''),
  );
  if (report.stack) {
    breadcrumb(`web stack: ${report.stack}`);
  }
  // The page's own stack goes in the log above, not on the Error: RNFB parses
  // Error.stack itself and drops the report if the format surprises it.
  reportError(new Error(`${report.kind}: ${report.message}`), group);
}

export function reportRendererGone(platform: string, didCrash?: boolean): void {
  const cause =
    didCrash === undefined ? 'terminated' : didCrash ? 'crashed' : 'killed';
  reportError(
    new Error(`WebView renderer ${cause} (${platform})`),
    'WebViewRendererGone',
  );
}

/**
 * A load the user was left looking at the error screen for. `ours` says
 * whether the url is on one of our addresses: an outside page is logged by
 * its origin only, as in the page breadcrumbs.
 */
export function reportLoadFailure(
  detail: WebViewErrorDetail,
  source: 'load' | 'http',
  ours: boolean,
): void {
  const kind = source === 'http' ? 'http' : classifyWebViewError(detail);
  if (detail.url) {
    breadcrumb(`failed url ${pageForLog(detail.url, ours)}`);
  }
  reportError(
    new Error(`${detail.code} ${detail.description ?? ''}`.trim()),
    `WebViewLoadFailed ${kind}`,
  );
}
