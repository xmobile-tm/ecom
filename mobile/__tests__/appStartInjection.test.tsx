import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { DEV_ORIGINS } from '../src/lib/origins';

// The screen with its native modules replaced, to check which WebView gets the
// app's start time and that nothing else about the injected script changes.

const mockStorage = new Map<string, string>();
const mockTakeAppStartScript = jest.fn();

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
    onMessage: () => () => {},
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
  WifiOff: () => null,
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

const START_JS = '/* app start */';
let tree: ReactTestRenderer.ReactTestRenderer;

const webView = () => tree.root.findByType('WebView' as any);
const injected = () => webView().props.injectedJavaScriptBeforeContentLoaded;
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

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  // No address answers the ping, so the app stays on the first one.
  globalThis.fetch = jest.fn().mockRejectedValue(new Error('offline')) as any;
  mockStorage.clear();
  mockStorage.set('HAS_SEEN_ONBOARDING', 'true');
  mockStorage.set('APP_VERSION', '1.0.0');
  mockTakeAppStartScript.mockReset().mockReturnValue(START_JS);
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('adds the start time in front of an otherwise unchanged script', async () => {
  await open();
  const withStart = injected();
  await act(async () => tree.unmount());
  mockTakeAppStartScript.mockReturnValue('');
  await open();

  expect(injected()).toContain('NEXT_LOCALE');
  expect(withStart).toBe(START_JS + injected());
  expect(mockTakeAppStartScript).toHaveBeenLastCalledWith(false);
});

test('keeps the script as it is once the page has loaded', async () => {
  await open();
  const before = injected();
  const opened = webView();
  await act(async () => {
    webView().props.onLoadStart({ nativeEvent: { url: 'http://x/' } });
    webView().props.onLoad();
    webView().props.onNavigationStateChange({ canGoBack: true, url: 'x' });
  });
  await tick(100);

  expect(injected()).toBe(before);
  // Not replaced by a new WebView either.
  expect(webView() === opened).toBe(true);
});

test('leaves it out of the WebView opened after a failed load', async () => {
  await open();
  const before = injected();
  await act(async () => {
    webView().props.onError({
      nativeEvent: { code: -1001, description: 'timeout', url: 'http://x/' },
    });
  });
  await tick(1500);

  expect(START_JS + injected()).toBe(before);
});

test('leaves it out of the WebView opened on another address', async () => {
  const relay = DEV_ORIGINS[1];
  globalThis.fetch = jest.fn(async (url: string) => {
    if (!url.startsWith(relay)) throw new Error('unreachable');
    return {
      ok: true,
      json: async () => ({ success: true, message: 'pong' }),
    };
  }) as any;
  await open();
  await tick(100);

  expect(webView().props.source.uri).toBe(relay);
  expect(injected()).toContain('NEXT_LOCALE');
  expect(injected()).not.toContain(START_JS);
});

test('says when onboarding is shown', async () => {
  mockStorage.delete('HAS_SEEN_ONBOARDING');
  await open();
  expect(mockTakeAppStartScript).toHaveBeenCalledWith(true);
});
