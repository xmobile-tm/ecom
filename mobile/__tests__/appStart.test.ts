import {
  appStartScript,
  MAX_START_TO_WEBVIEW_MS,
  trustedStart,
} from '../src/lib/appStart';

const mockStartupTime = jest.fn();
jest.mock('react-native-device-info', () => ({
  __esModule: true,
  default: { getStartupTimeSync: () => mockStartupTime() },
}));

const NOW = 1_800_000_000_000;
const coldStart = {
  startedAt: NOW - 1500,
  now: NOW,
  appState: 'active',
  showsOnboarding: false,
  startedInBackground: false,
};

describe('trustedStart', () => {
  it('returns the start of a plain cold start', () => {
    expect(trustedStart(coldStart)).toBe(NOW - 1500);
    expect(trustedStart({ ...coldStart, appState: 'inactive' })).toBe(
      NOW - 1500,
    );
  });

  it('accepts a start up to the limit and no older', () => {
    const oldest = NOW - MAX_START_TO_WEBVIEW_MS;
    expect(trustedStart({ ...coldStart, startedAt: oldest })).toBe(oldest);
    expect(trustedStart({ ...coldStart, startedAt: oldest - 1 })).toBeNull();
  });

  it.each([
    ['onboarding is shown', { showsOnboarding: true }],
    ['a background message came first', { startedInBackground: true }],
    ['the app is in the background', { appState: 'background' }],
    ['the app state is unknown', { appState: null }],
    ['the start is in the future', { startedAt: NOW + 1 }],
    ['the library does not know', { startedAt: -1 }],
    ['the value is in seconds', { startedAt: NOW / 1000 }],
    ['the value is not a number', { startedAt: String(NOW - 1500) }],
    ['the value is NaN', { startedAt: NaN }],
    ['the value is missing', { startedAt: undefined }],
  ])('returns null when %s', (_label, change) => {
    expect(trustedStart({ ...coldStart, ...change })).toBeNull();
  });
});

describe('appStartScript', () => {
  // Runs the script as a page would, with that page's window and storage.
  const run = (script: string, sessionStorage: unknown) => {
    const page: Record<string, unknown> = {};
    // eslint-disable-next-line no-new-func
    new Function('window', 'sessionStorage', script)(page, sessionStorage);
    return page.__XMOBILE_APP_STARTED_AT__;
  };
  const newStorage = () => {
    const items = new Map<string, string>();
    return {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
    };
  };

  it('is empty without a start time', () => {
    expect(appStartScript(null)).toBe('');
  });

  it('sets the value in the first document only', () => {
    const script = appStartScript(NOW);
    const storage = newStorage();
    expect(run(script, storage)).toBe(NOW);
    expect(run(script, storage)).toBeUndefined();
  });

  it('leaves the scripts after it running when storage is blocked', () => {
    const blocked = {
      getItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(run(appStartScript(NOW), blocked)).toBeUndefined();
  });
});

describe('takeAppStartScript', () => {
  // Each test is a new launch: the module remembers what happened in this one.
  const launch = (): typeof import('../src/lib/appStart') => {
    jest.resetModules();
    require('react-native').AppState.currentState = 'active';
    return require('../src/lib/appStart');
  };

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    mockStartupTime.mockReset().mockReturnValue(NOW - 1500);
  });
  afterEach(() => jest.restoreAllMocks());

  it('gives the script once per launch', () => {
    const lib = launch();
    expect(lib.takeAppStartScript(false)).toBe(appStartScript(NOW - 1500));
    expect(lib.takeAppStartScript(false)).toBe('');
  });

  it('gives nothing for the rest of a launch that showed onboarding', () => {
    const lib = launch();
    expect(lib.takeAppStartScript(true)).toBe('');
    expect(lib.takeAppStartScript(false)).toBe('');
  });

  it('gives nothing after a background message', () => {
    const lib = launch();
    lib.noteBackgroundMessage();
    expect(lib.takeAppStartScript(false)).toBe('');
  });

  it('gives nothing while the app is in the background', () => {
    const lib = launch();
    require('react-native').AppState.currentState = 'background';
    expect(lib.takeAppStartScript(false)).toBe('');
  });

  it('never throws', () => {
    mockStartupTime.mockImplementation(() => {
      throw new Error('no native module');
    });
    expect(launch().takeAppStartScript(false)).toBe('');
  });
});
