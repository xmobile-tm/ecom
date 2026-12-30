export type BridgeMessage = { type?: string; payload?: any };

export function parseBridgeMessage(raw: unknown): BridgeMessage | null {
  if (typeof raw !== 'string') {
    return raw != null && typeof raw === 'object'
      ? (raw as BridgeMessage)
      : null;
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed != null && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The mobile app's WebView as the page sees it. The app sets a
 * `__XMOBILE_NATIVE_*__` flag for each message type it handles, so pages fall
 * back to browser behaviour on older app builds. Users: nativeFiles.ts
 * (SHARE_FILES / SAVE_FILES), shareLink.ts (SHARE_LINK).
 */
/* eslint-disable no-underscore-dangle */
export type RNWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  __XMOBILE_NATIVE_FILES__?: number;
  __XMOBILE_NATIVE_SHARE__?: number;
  __XMOBILE_WEB_BANNER__?: number;
};
/* eslint-enable no-underscore-dangle */

export const rnWindow = (): RNWindow | undefined =>
  typeof window === 'undefined' ? undefined : (window as RNWindow);

/** Running inside the mobile app's WebView (any version). */
export const isInApp = (): boolean => Boolean(rnWindow()?.ReactNativeWebView);
