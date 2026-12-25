import { afterEach, describe, expect, it, vi } from 'vitest';

describe('ApiEndpoints BASE_URL', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('uses production host in production', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'production');
    const { default: base } = await import('@/lib/ApiEndpoints');
    expect(base).toBe('https://xmobile.com.tm');
  });

  it('uses the https staging host in staging', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'staging');
    const { default: base } = await import('@/lib/ApiEndpoints');
    expect(base).toBe('https://dev.xmobile.com.tm');
  });

  it('builds dev URL from NEXT_PUBLIC_HOST and PORT', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'development');
    vi.stubEnv('NEXT_PUBLIC_HOST', '192.168.1.5');
    vi.stubEnv('NEXT_PUBLIC_PORT', '3003');
    const { default: base } = await import('@/lib/ApiEndpoints');
    expect(base).toBe('http://192.168.1.5:3003');
  });
});

describe('ApiEndpoints in the browser', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it.each(['production', 'staging', 'development'])(
    "calls the API on the page's own host in %s, so it works through the relay",
    async (appEnv) => {
      vi.stubEnv('NEXT_PUBLIC_APP_ENV', appEnv);
      vi.stubGlobal('window', {
        location: { protocol: 'https:', host: 'xmobiletm.com' },
      });
      const { default: base } = await import('@/lib/ApiEndpoints');
      expect(base).toBe('');
      expect(`${base}/api/ping`).toBe('/api/ping');
    },
  );

  it('keeps the official address for canonical links', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'production');
    vi.stubGlobal('window', {
      location: { protocol: 'https:', host: 'xmobiletm.com' },
    });
    const { SITE_URL } = await import('@/lib/ApiEndpoints');
    expect(SITE_URL).toBe('https://xmobile.com.tm');
  });
});

describe('ApiEndpoints WS_BASE_URL', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('uses the production socket in production', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'production');
    const { WS_BASE_URL } = await import('@/lib/ApiEndpoints');
    expect(WS_BASE_URL).toBe('wss://xmobile.com.tm');
  });

  it("uses staging's own socket in a staging production build", async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'staging');
    vi.stubEnv('NODE_ENV', 'production');
    const { WS_BASE_URL } = await import('@/lib/ApiEndpoints');
    expect(WS_BASE_URL).toBe('wss://dev.xmobile.com.tm');
  });

  it('uses NEXT_PUBLIC_WS_URL locally', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'local');
    vi.stubEnv('NEXT_PUBLIC_WS_URL', 'ws://localhost:4000');
    const { WS_BASE_URL } = await import('@/lib/ApiEndpoints');
    expect(WS_BASE_URL).toBe('ws://localhost:4000');
  });
});

describe('getWsBaseUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  const onPage = (protocol: string, host: string) =>
    vi.stubGlobal('window', { location: { protocol, host } });

  it('follows the page host in production, so chat works through the relay', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'production');
    onPage('https:', 'xmobiletm.com');
    const { getWsBaseUrl } = await import('@/lib/ApiEndpoints');
    expect(getWsBaseUrl()).toBe('wss://xmobiletm.com');
  });

  it('keeps the main host when the page is on it', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'production');
    onPage('https:', 'xmobile.com.tm');
    const { getWsBaseUrl } = await import('@/lib/ApiEndpoints');
    expect(getWsBaseUrl()).toBe('wss://xmobile.com.tm');
  });

  it('follows the page host in staging', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'staging');
    onPage('https:', 'dev.xmobile.com.tm');
    const { getWsBaseUrl } = await import('@/lib/ApiEndpoints');
    expect(getWsBaseUrl()).toBe('wss://dev.xmobile.com.tm');
  });

  it('uses ws:// for a page served over plain http', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'production');
    onPage('http:', 'xmobile.com.tm');
    const { getWsBaseUrl } = await import('@/lib/ApiEndpoints');
    expect(getWsBaseUrl()).toBe('ws://xmobile.com.tm');
  });

  it('falls back to the fixed host without a window (server render)', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'production');
    const { getWsBaseUrl } = await import('@/lib/ApiEndpoints');
    expect(getWsBaseUrl()).toBe('wss://xmobile.com.tm');
  });

  it('keeps NEXT_PUBLIC_WS_URL locally, where chat runs on its own port', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'local');
    vi.stubEnv('NEXT_PUBLIC_WS_URL', 'ws://localhost:4000');
    onPage('http:', 'localhost:3003');
    const { getWsBaseUrl } = await import('@/lib/ApiEndpoints');
    expect(getWsBaseUrl()).toBe('ws://localhost:4000');
  });
});
