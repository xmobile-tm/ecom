import React from 'react';
import { Animated, View } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { FIRST_PAINT_JS, isFirstPaintOf } from '../src/lib/firstPaint';
import { LOAD_DEADLINE_MS } from '../src/lib/loadRetry';
import { DEV_ORIGINS } from '../src/lib/origins';

const mockStorage = new Map<string, string>();
const mockTakeAppStartScript = jest.fn();
let mockPush: (message: unknown) => Promise<void>;

jest.mock('../src/lib/appStart', () => ({
  takeAppStartScript: (showsOnboarding: boolean) =>
    mockTakeAppStartScript(showsOnboarding),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => mockStorage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      mockStorage.set(key, value);
    },
    removeItem: async (key: string) => {
      mockStorage.delete(key);
    },
  },
}));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { addEventListener: () => () => {} },
}));
jest.mock('@react-native-cookies/cookies', () => ({
  __esModule: true,
  default: { get: async () => ({}), set: async () => true },
}));
jest.mock('@react-native-firebase/messaging', () => ({
  __esModule: true,
  default: () => ({
    isDeviceRegisteredForRemoteMessages: true,
    getToken: async () => null,
    getInitialNotification: async () => null,
    onMessage: (handler: typeof mockPush) => {
      mockPush = handler;
      return () => {};
    },
    onNotificationOpenedApp: () => () => {},
    onTokenRefresh: () => () => {},
  }),
}));
jest.mock('../src/lib/crashlytics', () => ({
  breadcrumb: jest.fn(),
  reportLoadFailure: jest.fn(),
  reportRendererGone: jest.fn(),
  reportWebError: jest.fn(),
  setCrashKeys: jest.fn(),
  setCrashUser: jest.fn(),
}));
jest.mock('react-native-device-info', () => ({
  __esModule: true,
  default: { getVersion: () => '1.0.0', getUniqueId: async () => 'id' },
}));
jest.mock('lucide-react-native', () => ({
  RefreshCw: () => null,
  WifiOff: 'WifiOff',
}));
jest.mock('../src/screens/OnboardingScreen', () => ({
  __esModule: true,
  default: () => null,
  ONBOARDING_SEEN_KEY: 'HAS_SEEN_ONBOARDING',
}));
jest.mock('react-native-webview', () => ({ WebView: 'WebView' }));
// Only the @3x file exists, which Jest can't resolve.
jest.mock('../src/assets/images/xmobile-logo.png', () => 1, { virtual: true });

const WebAppScreen = require('../src/screens/WebAppScreen').default;

const ORIGIN = DEV_ORIGINS[0];
let tree: ReactTestRenderer.ReactTestRenderer;

const webView = () => tree.root.findByType('WebView' as any);
const hasLogo = () =>
  tree.root.findAllByProps({ testID: 'loading-logo' }).length > 0;
const hasErrorScreen = () =>
  tree.root.findAllByType('WifiOff' as any).length > 0;
const tick = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
const open = async () => {
  await act(async () => {
    tree = ReactTestRenderer.create(<WebAppScreen />);
  });
  await tick(0);
};
// What the bridge guard puts in front of our own pages' messages on iOS.
const bridgeCode = () =>
  /xmb:[0-9a-f]{32}:/.exec(
    webView().props.injectedJavaScriptBeforeContentLoaded,
  )![0];
const post = async (
  message: object,
  url = `${ORIGIN}/`,
  code = bridgeCode(),
) => {
  await act(async () => {
    webView().props.onMessage({
      nativeEvent: { url, data: code + JSON.stringify(message) },
    });
  });
  await tick(0);
};
const sendFirstPaint = (origin: string) =>
  post({ type: 'FIRST_PAINT', payload: { origin } });
const killRenderer = () =>
  act(async () => {
    webView().props.onContentProcessDidTerminate();
  });

describe('WebAppScreen first paint', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest
      .spyOn(Animated, 'loop')
      .mockReturnValue({ start() {}, stop() {}, reset() {} } as any);
    globalThis.fetch = jest.fn().mockRejectedValue(new Error('offline')) as any;
    mockStorage.clear();
    mockStorage.set('HAS_SEEN_ONBOARDING', 'true');
    mockStorage.set('APP_VERSION', '1.0.0');
    mockTakeAppStartScript.mockReset().mockReturnValue('');
  });

  afterEach(async () => {
    await act(async () => tree.unmount());
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('shows the logo before anything paints or loads', async () => {
    await open();
    expect(hasLogo()).toBe(true);
    expect(webView().props.startInLoadingState).toBe(false);
    expect(webView().props.renderLoading).toBeUndefined();
  });

  test('hides the logo after FIRST_PAINT from the right origin without onLoad', async () => {
    await open();
    await sendFirstPaint(ORIGIN);
    expect(hasLogo()).toBe(false);
  });

  test('keeps the logo shown for FIRST_PAINT from a wrong origin', async () => {
    await open();
    await sendFirstPaint('https://other.example');
    expect(hasLogo()).toBe(true);
  });

  test('keeps the logo for a FIRST_PAINT the bridge does not trust', async () => {
    await open();
    const message = { type: 'FIRST_PAINT', payload: { origin: ORIGIN } };
    await post(message, 'https://other.example/');
    expect(hasLogo()).toBe(true);
    await post(message, `${ORIGIN}/`, '');
    expect(hasLogo()).toBe(true);
  });

  test('shows the logo after the renderer dies until the new WebView paints', async () => {
    await open();
    const firstWebView = webView();
    await sendFirstPaint(ORIGIN);
    expect(hasLogo()).toBe(false);

    await killRenderer();
    expect(webView()).not.toBe(firstWebView);
    expect(hasLogo()).toBe(true);

    await sendFirstPaint(ORIGIN);
    expect(hasLogo()).toBe(false);
  });

  test('shows pushes itself again once the page with its own banner has died', async () => {
    const bannerShown = () =>
      tree.root.findAll(node => node.props.children === 'Order sent').length >
      0;
    const push = () =>
      act(async () => {
        await mockPush({
          messageId: '1',
          notification: { title: 'Order sent', body: 'Today' },
        });
      });
    await open();
    await post({ type: 'WEB_BANNER_READY' });
    await push();
    expect(bannerShown()).toBe(false);

    await killRenderer();
    await push();
    expect(bannerShown()).toBe(true);
  });

  test('hides the logo on onLoad alone as a fallback', async () => {
    await open();
    await act(async () => {
      webView().props.onLoad();
    });
    await tick(0);
    expect(hasLogo()).toBe(false);
  });

  test('shows the logo again after onError and retry remount until the new WebView paints', async () => {
    await open();
    const firstWebView = webView();
    await sendFirstPaint(ORIGIN);
    expect(hasLogo()).toBe(false);

    await act(async () => {
      webView().props.onError({
        nativeEvent: { code: -1001, description: 'timeout', url: `${ORIGIN}/` },
      });
    });
    await tick(1500);

    expect(webView()).not.toBe(firstWebView);
    expect(hasLogo()).toBe(true);

    await sendFirstPaint(ORIGIN);
    expect(hasLogo()).toBe(false);
  });

  test('does not replace a painted page with the error screen when 45+ s pass without onLoad', async () => {
    await open();
    await act(async () => {
      webView().props.onLoadStart({ nativeEvent: { url: `${ORIGIN}/` } });
    });
    await sendFirstPaint(ORIGIN);
    expect(hasLogo()).toBe(false);

    await tick(LOAD_DEADLINE_MS + 15000);
    expect(hasLogo()).toBe(false);
    expect(hasErrorScreen()).toBe(false);
  });

  test('renderError returns an empty View', async () => {
    await open();
    const errorEl = webView().props.renderError();
    expect(errorEl.type).toBe(View);
    expect(errorEl.props.children).toBeUndefined();
  });
});

describe('isFirstPaintOf', () => {
  test('matches the base origin with or without a trailing slash', () => {
    expect(
      isFirstPaintOf(
        { origin: 'https://xmobile.com.tm' },
        'https://xmobile.com.tm',
      ),
    ).toBe(true);
    expect(
      isFirstPaintOf(
        { origin: 'https://xmobile.com.tm' },
        'https://xmobile.com.tm/',
      ),
    ).toBe(true);
    expect(
      isFirstPaintOf({ origin: 'https://other.com' }, 'https://xmobile.com.tm'),
    ).toBe(false);
    expect(isFirstPaintOf(null, 'https://xmobile.com.tm')).toBe(false);
    expect(isFirstPaintOf({}, 'https://xmobile.com.tm')).toBe(false);
  });
});

describe('FIRST_PAINT_JS', () => {
  type Entry = { name: string };
  type ObserverCallback = (
    list: { getEntries: () => Entry[] },
    obs: any,
  ) => void;

  function makeFakeEnv(protocol: string, origin: string) {
    const callbacks: ObserverCallback[] = [];
    const disconnect = jest.fn();
    const observe = jest.fn();
    const postMessage = jest.fn();

    class FakePerformanceObserver {
      constructor(cb: ObserverCallback) {
        callbacks.push(cb);
      }

      observe = observe;

      disconnect = disconnect;
    }

    const fakeWindow: Record<string, any> = {
      location: { protocol, origin },
      PerformanceObserver: FakePerformanceObserver,
    };
    fakeWindow.top = fakeWindow;

    const run = () => {
      // eslint-disable-next-line no-new-func
      const fn = new Function('window', 'PerformanceObserver', FIRST_PAINT_JS);
      fn(fakeWindow, FakePerformanceObserver);
    };

    const emit = (entries: Entry[]) => {
      callbacks.forEach(cb =>
        cb({ getEntries: () => entries }, { disconnect }),
      );
    };

    return {
      fakeWindow,
      callbacks,
      observe,
      disconnect,
      postMessage,
      run,
      emit,
    };
  }

  test('posts once on first-contentful-paint and ignores a second run', () => {
    const env = makeFakeEnv('https:', 'https://xmobile.com.tm');
    // ReactNativeWebView may appear only after the script starts.
    env.run();
    env.fakeWindow.ReactNativeWebView = { postMessage: env.postMessage };

    // A second injection in the same document must be a no-op.
    env.run();
    expect(env.observe).toHaveBeenCalledTimes(1);
    expect(env.observe).toHaveBeenCalledWith({ type: 'paint', buffered: true });

    env.emit([{ name: 'first-paint' }]);
    expect(env.postMessage).not.toHaveBeenCalled();

    env.emit([
      { name: 'first-contentful-paint' },
      { name: 'first-contentful-paint' },
    ]);
    env.emit([{ name: 'first-contentful-paint' }]);

    expect(env.disconnect).toHaveBeenCalledTimes(1);
    expect(env.postMessage).toHaveBeenCalledTimes(1);
    expect(JSON.parse(env.postMessage.mock.calls[0][0])).toEqual({
      type: 'FIRST_PAINT',
      payload: { origin: 'https://xmobile.com.tm' },
    });
  });

  test('posts nothing for chrome-error: protocol', () => {
    const env = makeFakeEnv('chrome-error:', 'null');
    env.fakeWindow.ReactNativeWebView = { postMessage: env.postMessage };
    env.run();
    expect(env.observe).not.toHaveBeenCalled();
    expect(env.postMessage).not.toHaveBeenCalled();
  });
});
