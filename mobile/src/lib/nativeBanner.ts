/**
 * In-app notification banner handshake between the WebView and the web page.
 * The app injects `window.__XMOBILE_WEB_BANNER__ = 1` before content loads;
 * when the page's banner component mounts and sees the flag, it posts
 * `{ type: 'WEB_BANNER_READY' }`. Until that arrives, the native side keeps
 * drawing its fallback banner. Older app builds never set the flag, so the
 * page renders no banner and users never see duplicates.
 */
export const NATIVE_BANNER_FLAG_JS = 'window.__XMOBILE_WEB_BANNER__ = 1;';
