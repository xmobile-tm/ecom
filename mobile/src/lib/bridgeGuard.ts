/**
 * Ties bridge messages to our own pages on iOS.
 *
 * react-native-webview reports a message's `url` as the sending frame's
 * request URL. While a page is navigating, that can already be the new
 * address, so an outside page sent to one of ours could post as ours. The
 * script below runs at the start of every main-frame document, and only on our
 * own pages does it wrap `window.ReactNativeWebView.postMessage` to put a code
 * in front of each message. The code lives only in that closure: an outside
 * page or an iframe posting through `window.webkit.messageHandlers` can't add
 * it, and the app drops what arrives without it.
 *
 * iOS only. Android injects the start script from onPageStarted, which can run
 * after the page's first scripts, so early messages would go out without the
 * code; there the sender's origin is reported directly
 * (WebMessageListener's sourceOrigin) and the URL check is enough.
 */

const HEX = '0123456789abcdef';

type Crypto = { getRandomValues?: (bytes: Uint8Array) => Uint8Array };

/** One random hex digit, from crypto.getRandomValues where the runtime has it. */
function secureDigits(): (() => number) | null {
  const crypto = (globalThis as { crypto?: Crypto }).crypto;
  if (typeof crypto?.getRandomValues !== 'function') return null;
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  return () => getRandomValues(new Uint8Array(1))[0] / 256;
}

/**
 * 128 random bits as hex. Hermes has no crypto.getRandomValues, so the app
 * falls back to Math.random. That is not a secure generator, but guessing the
 * code would mean predicting the app's own generator, and pages run in the
 * WebView's separate engine where none of its outputs can be seen.
 */
export function makeBridgeCode(
  random: () => number = secureDigits() ?? Math.random,
): string {
  let code = '';
  for (let i = 0; i < 32; i += 1) {
    code += HEX[Math.floor(random() * 16) % 16];
  }
  return `xmb:${code}:`;
}

/**
 * Each origin as `scheme//host`, without `www.`, as the script builds it from
 * `location`. The scheme counts: an http page on our host is not ours.
 */
function sitesOf(origins: readonly string[]): string[] {
  return origins
    .map(origin => /^(https?:)\/\/([^/?#]+)/i.exec(origin))
    .filter((match): match is RegExpExecArray => match !== null)
    .map(([, scheme, host]) =>
      `${scheme}//${host.replace(/^www\./i, '')}`.toLowerCase(),
    );
}

/**
 * The start-of-document script. ES5. Only for
 * injectedJavaScriptBeforeContentLoaded, never injectJavaScript: in a page
 * that is already up, an outside page could have replaced the built-ins the
 * origin check uses. It marks the object it wrapped, so a second run would
 * not add the code twice.
 */
export function bridgeGuardJs(
  code: string,
  origins: readonly string[],
): string {
  return `
  (function () {
    var rn = window.ReactNativeWebView;
    var handlers = window.webkit && window.webkit.messageHandlers;
    var send = handlers && handlers.ReactNativeWebView;
    if (!rn || !send || rn.__xmobileGuard) { return; }
    var sites = ${JSON.stringify(sitesOf(origins))};
    var site = (location.protocol + '//' + location.host.replace(/^www\\./i, '')).toLowerCase();
    if (sites.indexOf(site) === -1) { return; }
    var code = ${JSON.stringify(code)};
    rn.postMessage = function (data) { send.postMessage(code + String(data)); };
    rn.__xmobileGuard = true;
  })();`;
}

/**
 * The message without its code, or null when the code is missing. With no
 * code (Android) the message passes as it is.
 */
export function openBridgeMessage(
  data: string,
  code: string | null,
): string | null {
  if (code === null) return data;
  return data.startsWith(code) ? data.slice(code.length) : null;
}
