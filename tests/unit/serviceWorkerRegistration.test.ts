import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function createMockServiceWorker() {
  const registration = {
    scope: '/',
    installing: null,
    addEventListener: vi.fn(),
    unregister: vi.fn().mockResolvedValue(true),
  } as unknown as ServiceWorkerRegistration;

  const register = vi.fn().mockResolvedValue(registration);
  const serviceWorker = {
    register,
    ready: Promise.resolve(registration),
    controller: null as ServiceWorker | null,
  };

  return { registration, register, serviceWorker };
}

describe('serviceWorker registration', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('registers the service worker when Notification API is absent (e.g. iOS Safari tab)', async () => {
    const { registration, register, serviceWorker } = createMockServiceWorker();

    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      serviceWorker,
    });

    const sw = await import('@/pages/lib/serviceWorker');

    expect(sw.canRegisterServiceWorker()).toBe(true);
    expect(sw.isServiceWorkerSupported()).toBe(false);

    const result = await sw.registerServiceWorker();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    expect(result).toBe(registration);

    // Notification helpers must still refuse when Notification is absent
    await expect(
      sw.showNotificationViaServiceWorker({
        id: 'notif-1',
        title: 'Test',
        content: 'Hello',
      }),
    ).resolves.toBe(false);
  });

  it('does not register the service worker inside a WebView', async () => {
    const { register, serviceWorker } = createMockServiceWorker();

    vi.stubGlobal('window', {
      Notification: {},
      ReactNativeWebView: { postMessage: vi.fn() },
    });
    vi.stubGlobal('navigator', {
      userAgent:
        'Mozilla/5.0 (Linux; Android 13; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/114.0.0.0 Mobile Safari/537.36',
      serviceWorker,
    });

    const sw = await import('@/pages/lib/serviceWorker');

    expect(sw.isWebView()).toBe(true);
    expect(sw.canRegisterServiceWorker()).toBe(false);
    expect(sw.isServiceWorkerSupported()).toBe(false);

    const result = await sw.registerServiceWorker();
    expect(result).toBeNull();
    expect(register).not.toHaveBeenCalled();
  });

  it('reports both registration and notification support when both APIs exist', async () => {
    const { registration, register, serviceWorker } = createMockServiceWorker();

    vi.stubGlobal('window', { Notification: {} });
    vi.stubGlobal('navigator', {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      serviceWorker,
    });

    const sw = await import('@/pages/lib/serviceWorker');

    expect(sw.canRegisterServiceWorker()).toBe(true);
    expect(sw.isServiceWorkerSupported()).toBe(true);

    const result = await sw.registerServiceWorker();
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    expect(result).toBe(registration);
  });

  it('does not register when navigator.serviceWorker is missing', async () => {
    vi.stubGlobal('window', { Notification: {} });
    vi.stubGlobal('navigator', {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
    });

    const sw = await import('@/pages/lib/serviceWorker');

    expect(sw.canRegisterServiceWorker()).toBe(false);
    expect(sw.isServiceWorkerSupported()).toBe(false);
    await expect(sw.registerServiceWorker()).resolves.toBeNull();
  });
});
