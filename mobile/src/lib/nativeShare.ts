import { Share } from 'react-native';

/**
 * Sharing a link (product pages) from the web app. Android WebView has no Web
 * Share API, so the page posts SHARE_LINK over the WebView bridge and React
 * Native's built-in Share opens the system share sheet. The page only uses
 * this when `window.__XMOBILE_NATIVE_SHARE__` is set, so older app builds
 * without this handler fall back to the browser behaviour.
 */

/** Set by injectedJavaScriptBeforeContentLoaded so the page knows we can. */
export const NATIVE_SHARE_FLAG_JS = 'window.__XMOBILE_NATIVE_SHARE__ = 1;';

export type ShareLinkRequest = { url: string; title: string | null };

const MAX_URL_LENGTH = 2048;
const MAX_TITLE_LENGTH = 300;

/** Validates a SHARE_LINK payload from the page. */
export function parseShareLinkRequest(
  payload: unknown,
): ShareLinkRequest | null {
  if (payload == null || typeof payload !== 'object') return null;
  const { url, title } = payload as Record<string, unknown>;
  if (typeof url !== 'string' || url.length > MAX_URL_LENGTH) return null;
  if (!/^https?:\/\//i.test(url)) return null;
  return {
    url,
    title:
      typeof title === 'string' && title.trim() !== ''
        ? title.slice(0, MAX_TITLE_LENGTH)
        : null,
  };
}

/** Opens the system share sheet; never throws. */
export async function handleShareLinkRequest(payload: unknown): Promise<void> {
  const request = parseShareLinkRequest(payload);
  if (!request) return;
  const { url, title } = request;
  try {
    // The link travels inside the message on both platforms. Android ignores
    // `url`, and on iOS some share targets keep only one of message/url, so
    // a separate `url` could drop either the name or the link.
    await Share.share(
      { message: title ? `${title}\n${url}` : url },
      title ? { dialogTitle: title } : undefined,
    );
  } catch (error) {
    console.warn('Share failed', error);
  }
}
