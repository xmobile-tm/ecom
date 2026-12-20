import {
  createCrashLoopGuard,
  createReportBudget,
  isIgnoredWebError,
  pageForLog,
  parseWebErrorPayload,
  redact,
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

describe('redact', () => {
  it('drops queries and fragments from urls inside text', () => {
    expect(
      redact(
        'Failed to fetch https://xmobile.com.tm/api/a?token=abc&x=1 (see https://x.tm/b#k=v)',
      ),
    ).toBe('Failed to fetch https://xmobile.com.tm/api/a (see https://x.tm/b)');
  });

  it('masks emails and token-like runs', () => {
    expect(redact('no user ali.veli+1@mail.tm here')).toBe(
      'no user [email] here',
    );
    expect(
      redact(
        'bad jwt eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
      ),
    ).toBe('bad jwt [token]');
  });

  it('masks phone numbers', () => {
    expect(redact('Error: user +99365123456 not found')).toBe(
      'Error: user [phone] not found',
    );
    expect(redact('call +993 65 12 34 56.')).toBe('call [phone].');
    expect(redact('no account for 8-65-12-34-56')).toBe(
      'no account for [phone]',
    );
    expect(redact('phone 65123456')).toBe('phone [phone]');
  });

  it('keeps line numbers, versions and short numbers', () => {
    const kept = [
      'at a (https://xmobile.com.tm/_next/static/chunks/8123456789-ab.js:1:23456789)',
      'order 1234567 failed',
      'app 1.2.12345678',
      'id-123456789',
    ];
    kept.forEach(text => expect(redact(text)).toBe(text));
  });

  it('keeps stack frames readable', () => {
    const frame =
      'at ProductCard (https://xmobile.com.tm/_next/static/chunks/src_pages_components_ProductCard_tsx-3f9a2b7c1d4e5f6a.js:1:2345)';
    expect(redact(frame)).toBe(frame);
  });

  it('drops queries from relative and other-scheme urls', () => {
    expect(redact('Request failed: /api/search?q=+99365123456')).toBe(
      'Request failed: /api/search',
    );
    expect(redact('bad link /reset?token=abc-def_123 here')).toBe(
      'bad link /reset here',
    );
    expect(redact('at f (webpack://app/./src/a.ts?1f2e:10:5)')).toBe(
      'at f (webpack://app/./src/a.ts:10:5)',
    );
    expect(redact('blob:https://xmobile.com.tm/9b1c#page=2')).toBe(
      'blob:https://xmobile.com.tm/9b1c',
    );
    expect(redact('url=/api/x?id=7 retrying')).toBe('url=/api/x retrying');
    expect(redact('got ?session=s3cr3t back')).toBe('got  back');
  });

  it('drops a query whose url or key=value only follows the first ?', () => {
    expect(redact('x?https://xmobile.com.tm/a?token=1 end')).toBe('x end');
    expect(redact('a=b?token=xyz end')).toBe('a=b end');
    expect(redact('foo#bar/x?token=abc end')).toBe('foo end');
  });

  it('leaves a ? or # in plain words alone', () => {
    for (const text of [
      'Why?',
      'Minified React error #418; visit the docs',
      "Unexpected token '?'",
      'a ? b : c',
    ]) {
      expect(redact(text)).toBe(text);
    }
  });

  it('masks a token or email right after punctuation', () => {
    expect(redact('k=a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8')).toBe('k=[token]');
    expect(redact('to:<ali@mail.tm>')).toBe('to:<[email]>');
  });
});

describe('pageForLog', () => {
  it('keeps our paths without the query', () => {
    expect(
      pageForLog('https://xmobile.com.tm/product/iphone-16?ref=x', true),
    ).toBe('https://xmobile.com.tm/product/iphone-16');
  });

  it('reduces outside pages to their origin', () => {
    expect(
      pageForLog('https://pay.example.com/session/s3cr3t-path?id=1', false),
    ).toBe('external https://pay.example.com');
    expect(pageForLog('about:blank', false)).toBe('external ?');
  });

  it('drops user:password from an outside origin', () => {
    expect(pageForLog('https://user:pw@pay.example.com/session/1', false)).toBe(
      'external https://pay.example.com',
    );
    expect(pageForLog('https://a@b@evil.example/', false)).toBe(
      'external https://evil.example',
    );
  });
});

describe('parseWebErrorPayload', () => {
  it('redacts the message and stack', () => {
    const report = parseWebErrorPayload({
      message: 'GET https://xmobile.com.tm/api/x?token=1 failed for a@b.tm',
      stack: 'at f (https://xmobile.com.tm/a.js?v=2:1:1)',
    });
    expect(report?.message).toBe(
      'GET https://xmobile.com.tm/api/x failed for [email]',
    );
    expect(report?.stack).toBe('at f (https://xmobile.com.tm/a.js:1:1)');
  });

  it('handles a huge message quickly and caps it', () => {
    const started = Date.now();
    const report = parseWebErrorPayload({
      message: 'a'.repeat(1_000_000),
      stack: `x@y.tm${'b'.repeat(1_000_000)}`,
    });
    expect(Date.now() - started).toBeLessThan(500);
    expect(report?.stack.length).toBeLessThanOrEqual(4000);
  });

  it('does not leak half a token cut off at a length limit', () => {
    const token = (pair: string) => pair.repeat(40);
    // Straddles the 300-character limit.
    expect(
      parseWebErrorPayload({ message: `${'word '.repeat(59)}${token('a1')}` })
        ?.message,
    ).not.toMatch(/a1a1/);
    // Straddles the raw cut; the tokens before it shrink to [token] and pull
    // what follows them under the limit.
    expect(
      parseWebErrorPayload({
        message: `${`${token('c3')} `.repeat(7)}${token('b2')}`,
      })?.message,
    ).not.toMatch(/b2b2/);
  });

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
