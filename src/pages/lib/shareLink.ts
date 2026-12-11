/**
 * Shares a link from the page. Inside the mobile app (RN WebView) the page
 * hands it to the app over the bridge (SHARE_LINK), because Android WebView
 * has no Web Share API. Elsewhere it uses the browser's own share sheet and,
 * where that is missing (many desktop browsers), copies the link instead.
 * Protocol: mobile/src/lib/nativeShare.ts. The app sets
 * `__XMOBILE_NATIVE_SHARE__` when it can handle SHARE_LINK, so older app
 * builds fall through to the browser paths.
 */
import { rnWindow } from '@/pages/lib/nativeBridge';

export type ShareLinkResult = 'shared' | 'copied' | 'cancelled' | 'failed';

// A second navigator.share while the sheet is still open rejects with
// InvalidStateError, so taps are ignored until the first share settles.
let sharing = false;

const copyToClipboard = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard API (plain http), or the browser refused the write
    return false;
  }
};

export async function shareLink(
  url: string,
  title?: string,
): Promise<ShareLinkResult> {
  const win = rnWindow();
  if (!win) return 'failed';

  // eslint-disable-next-line no-underscore-dangle
  if (win.ReactNativeWebView && (win.__XMOBILE_NATIVE_SHARE__ ?? 0) >= 1) {
    win.ReactNativeWebView.postMessage(
      JSON.stringify({
        type: 'SHARE_LINK',
        payload: { url, title: title ?? null },
      }),
    );
    return 'shared';
  }

  if (sharing) return 'cancelled';

  if (typeof navigator.share === 'function') {
    sharing = true;
    try {
      await navigator.share({ url, title });
      return 'shared';
    } catch (error) {
      if ((error as DOMException)?.name === 'AbortError') return 'cancelled';
      // Best effort: Chrome still allows the copy here, but Safari has
      // dropped the tap by now and refuses it, which the caller reports as
      // 'failed'.
    } finally {
      sharing = false;
    }
  }

  return (await copyToClipboard(url)) ? 'copied' : 'failed';
}
