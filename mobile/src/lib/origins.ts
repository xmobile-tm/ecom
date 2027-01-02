/**
 * The addresses the app can load the site from, and how it picks one.
 *
 * People in Turkmenistan on a VPN can't reach xmobile.com.tm: the VPN's
 * addresses are dropped at the border. The relay, xmobiletm.com, forwards to
 * the same server, so the app falls back to it (docs/vpn-access-relay.md).
 * Users never see which address is in use.
 */

/** In order of preference: direct is faster and spares the relay. */
export const PRODUCTION_ORIGINS = [
  'https://xmobile.com.tm',
  'https://xmobiletm.com',
] as const;

/**
 * Debug builds talk to the local Next server. The second address is a stand-in
 * relay (a local proxy in front of it, see mobile/README.md); if nothing
 * listens there, the app simply stays on the first.
 */
export const DEV_ORIGINS = ['http://localhost:3003', 'http://127.0.0.1:8090'];

// Generous: on a throttled VPN from TM a cold HTTPS request takes seconds. The
// wait rarely matters: see ACTIVE_GRACE_MS.
export const PROBE_TIMEOUT_MS = 6000;

// Once another address has answered, how much longer to wait for the one in
// use before counting it as down. An address a VPN can't reach never answers:
// without this, every switch waited out the whole timeout.
export const ACTIVE_GRACE_MS = 1000;

export type ProbeResults = Record<string, boolean>;

// Regexes, not `new URL()`: React Native's URL has no working `hostname`.
// The authority ends where a browser ends it, backslash included, and any
// userinfo makes the URL foreign: in `https://xmobile.com.tm:x@evil.example/`
// the host is evil.example.
const AUTHORITY = /^https?:\/\/([^/?#\\]*)/i;

function authorityOf(url: string): { host: string; port: string } | null {
  const match = AUTHORITY.exec(url);
  if (!match || match[1].includes('@')) return null;
  const [, host, port = ''] = /^([^:]*)(?::(\d*))?$/.exec(match[1]) ?? [];
  return host ? { host: host.toLowerCase(), port } : null;
}

function hostnameOf(url: string): string | null {
  return authorityOf(url)?.host ?? null;
}

/** The host without `www.`, so both spellings of an address count as one. */
function siteOf(url: string): string | null {
  const hostname = hostnameOf(url);
  return hostname ? hostname.replace(/^www\./, '') : null;
}

function schemeOf(url: string): string | null {
  return /^(https?):/i.exec(url)?.[1].toLowerCase() ?? null;
}

/**
 * The origin from `origins` whose host and port `url` has, whatever its
 * scheme: `http://xmobile.com.tm/` finds the https origin. Only for moving a
 * link onto an origin, never for trusting a page.
 */
function originOfHost(url: string, origins: readonly string[]): string | null {
  const site = siteOf(url);
  if (!site) return null;
  // Dev origins differ by port only on the same host, so compare the port too.
  const port = (u: string) => authorityOf(u)?.port ?? '';
  return (
    origins.find(
      origin => siteOf(origin) === site && port(origin) === port(url),
    ) ?? null
  );
}

/**
 * The origin from `origins` that `url` is on, or null if it isn't ours. The
 * scheme counts: an `http://` page on our host could have been rewritten by
 * anyone on the network, so it is not ours.
 */
export function originOf(
  url: string,
  origins: readonly string[],
): string | null {
  const origin = originOfHost(url, origins);
  return origin && schemeOf(origin) === schemeOf(url) ? origin : null;
}

/** Path, query and fragment of a URL, with one leading slash. */
function pathOf(url: string): string {
  const rest = url.replace(AUTHORITY, '');
  // One leading slash only: `//host` would leave the site.
  return `/${rest.replace(/^[/\\]+/, '')}`;
}

/** Path, query and fragment of a URL on one of our origins, else null. */
export function pathOnOurSite(
  url: string,
  origins: readonly string[],
): string | null {
  return originOf(url, origins) ? pathOf(url) : null;
}

/**
 * Where to open a link to our site from the address in use: the same path on
 * `active`. Null when the link is already on `active`, or isn't ours. An
 * `http://` link on one of our hosts moves too, onto https.
 */
export function redirectToActive(
  url: string,
  active: string,
  origins: readonly string[],
): string | null {
  const origin = originOfHost(url, origins);
  if (!origin) return null;
  // Already there. `www.` on the address in use counts as elsewhere: the
  // cookies aren't on that host.
  if (
    origin === active &&
    schemeOf(url) === schemeOf(active) &&
    hostnameOf(url) === hostnameOf(active)
  ) {
    return null;
  }
  return `${active}${pathOf(url)}`;
}

/**
 * A web page that isn't on one of our hosts: the app opens it in the system
 * browser, so no outside page ever runs next to the app's bridge. An `http://`
 * link on our host is not outside: redirectToActive moves it onto https.
 * Other schemes (tel:, blob:, about:) are not web pages and stay as they are.
 */
export function isOutsideLink(
  url: string,
  origins: readonly string[],
): boolean {
  return schemeOf(url) !== null && originOfHost(url, origins) === null;
}

/**
 * The domain the app writes its cookies for: `.xmobile.com.tm`-style in
 * production, the bare host locally (where document.cookie writes go
 * host-only).
 */
export function cookieDomainFor(origin: string, isDev: boolean): string {
  const hostname = hostnameOf(origin) ?? '';
  return isDev ? hostname : `.${hostname}`;
}

type FetchLike = (
  input: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

/**
 * True only for the site's real answer from `/api/ping`. Any other 200 -- a
 * captive Wi-Fi page, a block page -- fails, so it can't pass for our site.
 * The relay forwards /api/ping to the server, so a pong through it means the
 * whole path works.
 */
export async function probeOrigin(
  origin: string,
  timeoutMs: number = PROBE_TIMEOUT_MS,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${origin}/api/ping?t=${Date.now()}`, {
      signal: controller.signal,
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!response.ok) return false;
    const body = (await response.json()) as {
      success?: unknown;
      message?: unknown;
    } | null;
    return body?.success === true && body?.message === 'pong';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probes every origin at once. Resolves when all have answered or timed out,
 * except when `active` (the one in use) is still silent ACTIVE_GRACE_MS after
 * another has answered: then it resolves at once, counting the silent ones as
 * down, so a switch away from an unreachable address isn't held up. If
 * `active` is down and another works, it also resolves without waiting for
 * the rest.
 */
export function probeAll(
  origins: readonly string[],
  probe: (origin: string) => Promise<boolean>,
  active?: string,
  graceMs: number = ACTIVE_GRACE_MS,
): Promise<ProbeResults> {
  return new Promise(resolve => {
    const results: Record<string, boolean | undefined> = {};
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (graceTimer) clearTimeout(graceTimer);
      resolve(
        Object.fromEntries(
          origins.map(origin => [origin, results[origin] === true]),
        ),
      );
    };
    const otherWorks = () =>
      origins.some(origin => origin !== active && results[origin] === true);
    origins.forEach(origin => {
      probe(origin)
        .catch(() => false)
        .then(ok => {
          results[origin] = ok;
          if (origins.every(o => results[o] !== undefined)) {
            finish();
          } else if (active !== undefined && otherWorks()) {
            if (results[active] === false) {
              finish();
            } else if (results[active] === undefined && !graceTimer) {
              graceTimer = setTimeout(finish, graceMs);
            }
          }
        });
    });
  });
}

export type OriginDecision = {
  /** The first working origin in order of preference, or null if none works. */
  preferred: string | null;
  /**
   * Switch to `preferred` now. Only when the address in use is down: a switch
   * reloads the page, which would throw away whatever the user was doing.
   * A better address that comes back is remembered for the next launch.
   */
  switchNow: boolean;
};

export function decideOrigin(
  active: string,
  origins: readonly string[],
  results: ProbeResults,
): OriginDecision {
  const preferred = origins.find(origin => results[origin]) ?? null;
  return {
    preferred,
    switchNow: preferred !== null && preferred !== active && !results[active],
  };
}

/** The stored origin if it is still one we know, else the first choice. */
export function initialOrigin(
  stored: string | null,
  origins: readonly string[],
): string {
  return stored && origins.includes(stored) ? stored : origins[0];
}
