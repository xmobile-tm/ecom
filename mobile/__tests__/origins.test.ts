import {
  cookieDomainFor,
  decideOrigin,
  DEV_ORIGINS,
  initialOrigin,
  originOf,
  pathOnOurSite,
  probeAll,
  probeOrigin,
  PRODUCTION_ORIGINS,
  redirectToActive,
} from '../src/lib/origins';

const [MAIN, RELAY] = PRODUCTION_ORIGINS;

describe('originOf', () => {
  it.each([
    ['https://xmobile.com.tm/ru/product/a', MAIN],
    ['https://www.xmobile.com.tm/', MAIN],
    ['https://XMOBILETM.com/chat?sessionId=1', RELAY],
    ['https://xmobiletm.com', RELAY],
  ])('%s is on %s', (url, origin) => {
    expect(originOf(url, PRODUCTION_ORIGINS)).toBe(origin);
  });

  it.each([
    'https://xmobile.com.tm.evil.example/',
    'https://evil.example/https://xmobile.com.tm/',
    'https://dev.xmobile.com.tm/',
    'https://www.instagram.com/xmobiletm/',
    'tel:+99361004933',
    'about:blank',
  ])('%s is not ours', url => {
    expect(originOf(url, PRODUCTION_ORIGINS)).toBeNull();
  });

  it('tells dev origins apart by port', () => {
    expect(originOf('http://localhost:3003/x', DEV_ORIGINS)).toBe(
      DEV_ORIGINS[0],
    );
    expect(originOf('http://127.0.0.1:8090/x', DEV_ORIGINS)).toBe(
      DEV_ORIGINS[1],
    );
    expect(originOf('http://localhost:4000/x', DEV_ORIGINS)).toBeNull();
  });
});

describe('pathOnOurSite', () => {
  it.each([
    ['https://xmobile.com.tm/chat?sessionId=5', '/chat?sessionId=5'],
    ['https://xmobiletm.com', '/'],
    ['https://xmobiletm.com?x=1#y', '/?x=1#y'],
    ['https://xmobile.com.tm//evil.example/x', '/evil.example/x'],
  ])('%s -> %s', (url, path) => {
    expect(pathOnOurSite(url, PRODUCTION_ORIGINS)).toBe(path);
  });

  it('is null for other sites', () => {
    expect(
      pathOnOurSite('https://google.com/x', PRODUCTION_ORIGINS),
    ).toBeNull();
  });
});

describe('redirectToActive', () => {
  it('moves a link on the other address onto the one in use', () => {
    expect(
      redirectToActive(
        'https://xmobile.com.tm/orders/7',
        RELAY,
        PRODUCTION_ORIGINS,
      ),
    ).toBe('https://xmobiletm.com/orders/7');
    expect(
      redirectToActive('https://xmobiletm.com/sale', MAIN, PRODUCTION_ORIGINS),
    ).toBe('https://xmobile.com.tm/sale');
  });

  it('moves www onto the bare host, where the cookies are', () => {
    expect(
      redirectToActive(
        'https://www.xmobile.com.tm/a',
        MAIN,
        PRODUCTION_ORIGINS,
      ),
    ).toBe('https://xmobile.com.tm/a');
  });

  it('leaves links on the address in use, and other sites, alone', () => {
    expect(
      redirectToActive('https://xmobiletm.com/a', RELAY, PRODUCTION_ORIGINS),
    ).toBeNull();
    expect(
      redirectToActive('https://google.com/a', RELAY, PRODUCTION_ORIGINS),
    ).toBeNull();
  });
});

describe('cookieDomainFor', () => {
  it('is the dotted host in production and the bare host locally', () => {
    expect(cookieDomainFor(MAIN, false)).toBe('.xmobile.com.tm');
    expect(cookieDomainFor(RELAY, false)).toBe('.xmobiletm.com');
    expect(cookieDomainFor('http://localhost:3003', true)).toBe('localhost');
  });
});

describe('probeOrigin', () => {
  const answer = (ok: boolean, body: unknown) =>
    jest.fn().mockResolvedValue({ ok, json: async () => body });

  it('accepts only the real pong', async () => {
    const fetchImpl = answer(true, { success: true, message: 'pong' });
    await expect(probeOrigin(MAIN, 1000, fetchImpl)).resolves.toBe(true);
    expect(fetchImpl.mock.calls[0][0]).toMatch(
      /^https:\/\/xmobile\.com\.tm\/api\/ping\?t=\d+$/,
    );
  });

  it.each([
    ['a captive portal 200', answer(true, { hello: 'wifi login' })],
    ['an error status', answer(false, { success: true, message: 'pong' })],
    [
      'a non-JSON page',
      jest.fn().mockResolvedValue({
        ok: true,
        json: async () => {
          throw new SyntaxError('html');
        },
      }),
    ],
    [
      'a network error',
      jest.fn().mockRejectedValue(new TypeError('Network request failed')),
    ],
  ])('rejects %s', async (_label, fetchImpl) => {
    await expect(probeOrigin(MAIN, 1000, fetchImpl)).resolves.toBe(false);
  });

  it('gives up after the timeout', async () => {
    jest.useFakeTimers();
    try {
      const fetchImpl = jest.fn(
        (_url: string, init?: { signal?: AbortSignal }) =>
          new Promise<never>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new Error('aborted')),
            );
          }),
      );
      const result = probeOrigin(MAIN, 3000, fetchImpl);
      jest.advanceTimersByTime(3000);
      await expect(result).resolves.toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('probeAll', () => {
  it('reports each origin, counting a throwing probe as down', async () => {
    const results = await probeAll(PRODUCTION_ORIGINS, async origin => {
      if (origin === MAIN) throw new Error('boom');
      return true;
    });
    expect(results).toEqual({ [MAIN]: false, [RELAY]: true });
  });
});

describe('decideOrigin', () => {
  it('switches to the relay when the main address is down', () => {
    expect(
      decideOrigin(MAIN, PRODUCTION_ORIGINS, { [MAIN]: false, [RELAY]: true }),
    ).toEqual({ preferred: RELAY, switchNow: true });
  });

  it('switches back when the relay is down and the main address works', () => {
    expect(
      decideOrigin(RELAY, PRODUCTION_ORIGINS, { [MAIN]: true, [RELAY]: false }),
    ).toEqual({ preferred: MAIN, switchNow: true });
  });

  it("doesn't reload a working page just because the main address is back", () => {
    expect(
      decideOrigin(RELAY, PRODUCTION_ORIGINS, { [MAIN]: true, [RELAY]: true }),
    ).toEqual({ preferred: MAIN, switchNow: false });
  });

  it('stays put when nothing answers', () => {
    expect(
      decideOrigin(MAIN, PRODUCTION_ORIGINS, { [MAIN]: false, [RELAY]: false }),
    ).toEqual({ preferred: null, switchNow: false });
  });
});

describe('initialOrigin', () => {
  it('reuses the last working address, else the first', () => {
    expect(initialOrigin(RELAY, PRODUCTION_ORIGINS)).toBe(RELAY);
    expect(initialOrigin(null, PRODUCTION_ORIGINS)).toBe(MAIN);
    expect(initialOrigin('https://old-relay.example', PRODUCTION_ORIGINS)).toBe(
      MAIN,
    );
  });
});
