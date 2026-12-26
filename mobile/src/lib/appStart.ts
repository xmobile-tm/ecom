import { AppState } from 'react-native';
import DeviceInfo from 'react-native-device-info';

/**
 * Tells the page when the app started, so the web tracker can measure from the
 * tap on the icon to the first content (`page_load.appStart`).
 *
 * A wrong number is worse than none, so it is only passed on for a plain cold
 * start: the app was opened by the user and went straight to the page. It is
 * left out when
 * - onboarding is shown: the time would include reading the slides;
 * - a push woke the app in the background, or iOS prepared it ahead of time,
 *   and it was opened later: the start is then too long ago, or a background
 *   message came first (Android's clock for this stops while the phone
 *   sleeps, so the age alone can't be trusted there);
 * - the first WebView had to be replaced, after a failed load or to change
 *   address: WebAppScreen gives the script to the first one only. So the number
 *   covers launches that worked at the first attempt.
 */

// From the start of the process to the WebView being ready to mount. Well above
// what a slow phone needs; anything longer means the user wasn't waiting.
export const MAX_START_TO_WEBVIEW_MS = 10_000;

let startedInBackground = false;
let taken = false;

/** Called when a background message arrives (index.js). */
export function noteBackgroundMessage(): void {
  startedInBackground = true;
}

type Launch = {
  /** Start of the process, epoch ms. */
  startedAt: unknown;
  now: number;
  appState: string | null | undefined;
  showsOnboarding: boolean;
  startedInBackground: boolean;
};

/** The start time if this launch is one worth measuring, else null. */
export function trustedStart(launch: Launch): number | null {
  const { startedAt, now, appState } = launch;
  if (launch.showsOnboarding || launch.startedInBackground) return null;
  // iOS is still 'inactive' for a moment while the app opens.
  if (appState !== 'active' && appState !== 'inactive') return null;
  // The device library answers -1 when it doesn't know.
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)) return null;
  const age = now - startedAt;
  return age >= 0 && age <= MAX_START_TO_WEBVIEW_MS
    ? Math.round(startedAt)
    : null;
}

/**
 * The script for injectedJavaScriptBeforeContentLoaded. It runs in every
 * document the WebView opens but sets the value only in the first, using
 * sessionStorage, which lasts as long as the WebView. Taking the script out of
 * the prop after the first load would do the same, but on iOS any change to
 * that prop also copies the app's cookies over the page's again.
 */
export function appStartScript(startedAt: number | null): string {
  if (startedAt === null) return '';
  return `try { if (!sessionStorage.getItem('xm_app_start')) { sessionStorage.setItem('xm_app_start', '1'); window.__XMOBILE_APP_STARTED_AT__ = ${startedAt}; } } catch (e) {}`;
}

/**
 * The script for this launch, or ''. Only the first call can return one: on
 * Android the screen can be created again in a process that is still running.
 * Synchronous, so it doesn't hold up the WebView, and never throws.
 */
export function takeAppStartScript(showsOnboarding: boolean): string {
  if (taken) return '';
  taken = true;
  try {
    return appStartScript(
      trustedStart({
        // iOS: the kernel's start time of the process. Android: worked out from
        // Process.getStartUptimeMillis(). Both are epoch ms.
        startedAt: DeviceInfo.getStartupTimeSync(),
        now: Date.now(),
        appState: AppState.currentState,
        showsOnboarding,
        startedInBackground,
      }),
    );
  } catch {
    return '';
  }
}
