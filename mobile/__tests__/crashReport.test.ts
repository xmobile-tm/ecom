import {
  createCrashLoopGuard,
  createReportBudget,
  isIgnoredWebError,
  parseWebErrorPayload,
  stripQuery,
  WEB_ERROR_HOOK_JS,
  webErrorGroup,
} from '../src/lib/crashReport';

describe('stripQuery', () => {
  it('drops the query string and fragment', () => {
    expect(stripQuery('https://xmobile.com.tm/search?q=iphone#top')).toBe(
      'https://xmobile.com.tm/search',
    );
    expect(stripQuery('https://xmobile.com.tm/user/reset#token=abc')).toBe(
      'https://xmobile.com.tm/user/reset',
    );
  });

  it('leaves a bare path alone', () => {
    expect(stripQuery('https://xmobile.com.tm/product/a')).toBe(
      'https://xmobile.com.tm/product/a',
    );
  });
});

describe('parseWebErrorPayload', () => {
  it('rejects anything without a message', () => {
    expect(parseWebErrorPayload(null)).toBeNull();
    expect(parseWebErrorPayload('boom')).toBeNull();
    expect(parseWebErrorPayload({ kind: 'error' })).toBeNull();
    expect(parseWebErrorPayload({ message: '   ' })).toBeNull();
    expect(parseWebErrorPayload({ message: 42 })).toBeNull();
  });

  it('normalises fields and strips queries from urls', () => {
    expect(
      parseWebErrorPayload({
        kind: 'unhandledrejection',
        message: '  x is undefined ',
        stack: 'at a (b.js:1:2)',
        source: 'https://xmobile.com.tm/_next/app.js?v=1',
        line: 10,
        column: 'nope',
        page: 'https://xmobile.com.tm/cart?coupon=SECRET',
      }),
    ).toEqual({
      kind: 'unhandledrejection',
      message: 'x is undefined',
      stack: 'at a (b.js:1:2)',
      source: 'https://xmobile.com.tm/_next/app.js',
      line: 10,
      column: 0,
      page: 'https://xmobile.com.tm/cart',
    });
  });

  it('treats an unknown kind as a plain error and caps long fields', () => {
    const report = parseWebErrorPayload({
      kind: 'weird',
      message: 'm'.repeat(1000),
      stack: 's'.repeat(10000),
    });
    expect(report?.kind).toBe('error');
    expect(report?.message).toHaveLength(300);
    expect(report?.stack).toHaveLength(4000);
  });
});

describe('isIgnoredWebError', () => {
  const report = (message: string) => parseWebErrorPayload({ message })!;

  it('ignores opaque cross-origin and ResizeObserver errors', () => {
    expect(isIgnoredWebError(report('Script error.'))).toBe(true);
    expect(
      isIgnoredWebError(report('ResizeObserver loop limit exceeded')),
    ).toBe(true);
  });

  it('keeps real errors', () => {
    expect(isIgnoredWebError(report('x is not a function'))).toBe(false);
  });
});

describe('webErrorGroup', () => {
  const group = (message: string) =>
    webErrorGroup(parseWebErrorPayload({ message })!);

  it('folds numbers and hashes so variants share an issue', () => {
    expect(group('Loading chunk 812 failed')).toBe(
      group('Loading chunk 97 failed'),
    );
    expect(group('Failed to load 3f9a2b7c1d4e')).toBe(
      group('Failed to load a1b2c3d4e5f6'),
    );
  });

  it('keeps different messages apart and stays short', () => {
    expect(group('a is undefined')).not.toBe(group('b is undefined'));
    expect(group('x'.repeat(500)).length).toBeLessThanOrEqual(80);
  });
});

describe('createReportBudget', () => {
  it('passes each key once, up to the limit', () => {
    const budget = createReportBudget(2);
    expect(budget.take('a')).toBe(true);
    expect(budget.take('a')).toBe(false);
    expect(budget.take('b')).toBe(true);
    expect(budget.take('c')).toBe(false);
  });
});

describe('createCrashLoopGuard', () => {
  it('stops allowing once the limit is hit inside the window', () => {
    let t = 0;
    const guard = createCrashLoopGuard(3, 60_000, () => t);
    expect(guard.allow()).toBe(true);
    t = 10_000;
    expect(guard.allow()).toBe(true);
    t = 20_000;
    expect(guard.allow()).toBe(true);
    t = 30_000;
    expect(guard.allow()).toBe(false);
  });

  it('allows again once old events leave the window', () => {
    let t = 0;
    const guard = createCrashLoopGuard(1, 60_000, () => t);
    expect(guard.allow()).toBe(true);
    t = 61_000;
    expect(guard.allow()).toBe(true);
  });
});

describe('WEB_ERROR_HOOK_JS', () => {
  type Listener = (event: unknown) => void;

  const run = () => {
    const listeners: Record<string, Listener> = {};
    const posted: unknown[] = [];
    const window: Record<string, unknown> = {
      ReactNativeWebView: {
        postMessage: (data: string) => posted.push(JSON.parse(data)),
      },
      addEventListener: (name: string, fn: Listener) => {
        listeners[name] = fn;
      },
    };
    const location = {
      protocol: 'https:',
      host: 'xmobile.com.tm',
      pathname: '/cart',
    };
    const install = () =>
      // eslint-disable-next-line no-new-func
      new Function('window', 'location', WEB_ERROR_HOOK_JS)(window, location);
    install();
    return { listeners, posted, install };
  };

  it('forwards an uncaught error without the query string', () => {
    const { listeners, posted } = run();
    listeners.error({
      message: 'boom',
      error: { stack: 'Error: boom\n at x' },
      filename: 'https://xmobile.com.tm/_next/app.js',
      lineno: 3,
      colno: 7,
    });
    expect(posted).toEqual([
      {
        type: 'WEB_ERROR',
        payload: {
          kind: 'error',
          message: 'boom',
          stack: 'Error: boom\n at x',
          source: 'https://xmobile.com.tm/_next/app.js',
          line: 3,
          column: 7,
          page: 'https://xmobile.com.tm/cart',
        },
      },
    ]);
  });

  it('forwards rejections with a string or non-error reason', () => {
    const { listeners, posted } = run();
    listeners.unhandledrejection({ reason: 'nope' });
    listeners.unhandledrejection({ reason: { code: 1 } });
    expect(posted.map((m: any) => m.payload.message)).toEqual([
      'nope',
      '[object Object]',
    ]);
  });

  it('installs once and caps a page at ten messages', () => {
    const { listeners, posted, install } = run();
    const first = listeners.error;
    install();
    expect(listeners.error).toBe(first);
    for (let i = 0; i < 15; i += 1) {
      listeners.error({ message: `e${i}` });
    }
    expect(posted).toHaveLength(10);
  });
});
