/**
 * The site's official address: canonical and og: URLs in pages, links sent
 * outside the site, and the server's own fetches. The site is also reachable
 * through the relay (`xmobiletm.com`, docs/vpn-access-relay.md), so code in the
 * browser must not send requests here: use BASE_URL.
 */
// eslint-disable-next-line import/no-mutable-exports
let SITE_URL = '';
// Keyed on the app env rather than NODE_ENV: staging also runs a production
// build, and would otherwise open its chat socket on production.
// eslint-disable-next-line import/no-mutable-exports
let WS_BASE_URL: string | undefined;

if (process.env.NEXT_PUBLIC_APP_ENV === 'production') {
  SITE_URL = 'https://xmobile.com.tm';
  WS_BASE_URL = 'wss://xmobile.com.tm';
} else if (process.env.NEXT_PUBLIC_APP_ENV === 'staging') {
  SITE_URL = 'https://dev.xmobile.com.tm';
  WS_BASE_URL = 'wss://dev.xmobile.com.tm';
} else {
  SITE_URL = `http://${process.env.NEXT_PUBLIC_HOST ?? 'localhost'}:${process.env.NEXT_PUBLIC_PORT ?? 3000}`;
  WS_BASE_URL = process.env.NEXT_PUBLIC_WS_URL;
}

/**
 * Prefix for API calls. In the browser it is empty, so requests go to the host
 * the page was loaded from: `xmobile.com.tm` directly, or `xmobiletm.com` for
 * people on a VPN, who can't reach `xmobile.com.tm` itself. The server (SSR,
 * ISR) has no page host and calls the site's own address.
 */
const BASE_URL = typeof window === 'undefined' ? SITE_URL : '';

export { SITE_URL, WS_BASE_URL };

/**
 * Where the browser opens the chat socket. In production and staging it is the
 * host the page was loaded from. People on a VPN reach the site through the
 * relay (`xmobiletm.com`, docs/vpn-access-relay.md) and can't reach
 * `xmobile.com.tm` itself, so a socket to the fixed host would never connect.
 * nginx serves `/ws/` on every host the site is served from. Locally the chat
 * server runs on its own port, so dev keeps `NEXT_PUBLIC_WS_URL`.
 */
export function getWsBaseUrl(): string | undefined {
  const appEnv = process.env.NEXT_PUBLIC_APP_ENV;
  if (
    typeof window !== 'undefined' &&
    (appEnv === 'production' || appEnv === 'staging')
  ) {
    const { protocol, host } = window.location;
    return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}`;
  }
  return WS_BASE_URL;
}

export default BASE_URL;
