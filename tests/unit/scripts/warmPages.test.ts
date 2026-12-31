import { describe, expect, it, vi } from 'vitest';
import { pagePaths, warmPages } from '../../../scripts/systemd/warm-pages.mjs';

type CategoryNode = {
  slug: string | null;
  successorCategories?: CategoryNode[];
};

const makeResponse = (status = 200, body: BodyInit | null = null) =>
  new Response(body, { status });

describe('pagePaths', () => {
  it('orders categories before products with all 5 locales per slug', () => {
    const categories: CategoryNode[] = [
      { slug: 'phones', successorCategories: [] },
      { slug: 'laptops', successorCategories: [] },
    ];
    const slugs = ['iphone-16', 'macbook-air'];

    expect(pagePaths(categories, slugs)).toEqual([
      '/ru/product-category/phones',
      '/tk/product-category/phones',
      '/en/product-category/phones',
      '/tr/product-category/phones',
      '/ch/product-category/phones',
      '/ru/product-category/laptops',
      '/tk/product-category/laptops',
      '/en/product-category/laptops',
      '/tr/product-category/laptops',
      '/ch/product-category/laptops',
      '/ru/product/iphone-16',
      '/tk/product/iphone-16',
      '/en/product/iphone-16',
      '/tr/product/iphone-16',
      '/ch/product/iphone-16',
      '/ru/product/macbook-air',
      '/tk/product/macbook-air',
      '/en/product/macbook-air',
      '/tr/product/macbook-air',
      '/ch/product/macbook-air',
    ]);
  });

  it('handles nested, null, duplicate, and encoded slugs', () => {
    const categories: CategoryNode[] = [
      {
        slug: null,
        successorCategories: [
          {
            slug: 'smart phones',
            successorCategories: [
              { slug: 'аксессуары/чехлы', successorCategories: [] },
              { slug: 'smart phones', successorCategories: [] },
            ],
          },
        ],
      },
      { slug: '', successorCategories: [] },
    ];
    const slugs = ['smart phones', 'a?b%c', 'a?b%c', ''];

    const paths = pagePaths(categories, slugs);

    // Every slug generates 5 locales: 2 unique categories + 2 unique products.
    expect(paths).toHaveLength(20);
    expect(paths.slice(0, 5)).toEqual([
      '/ru/product-category/smart%20phones',
      '/tk/product-category/smart%20phones',
      '/en/product-category/smart%20phones',
      '/tr/product-category/smart%20phones',
      '/ch/product-category/smart%20phones',
    ]);
    expect(paths[5]).toBe(
      `/ru/product-category/${encodeURIComponent('аксессуары/чехлы')}`,
    );
    expect(paths[10]).toBe('/ru/product/smart%20phones');
    expect(paths[15]).toBe('/ru/product/a%3Fb%25c');
    expect(new Set(paths).size).toBe(paths.length);
  });
});

describe('warmPages', () => {
  it('requests every path once and drains the body', async () => {
    const paths = ['/ru/product/a', '/tk/product/a', '/en/product/a'];
    const requested: string[] = [];
    const responses: Response[] = [];

    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        requested.push(String(input));
        expect(init?.method).toBe('GET');
        expect(init?.redirect).toBe('manual');
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        const res = makeResponse(200, 'ok');
        responses.push(res);
        return res;
      },
    );
    const sleep = vi.fn(async () => {});
    const log = vi.fn();

    const result = await warmPages('http://127.0.0.1:3000/', paths, {
      fetch: fetchMock,
      sleep,
      log,
    });

    expect(requested.sort()).toEqual(
      paths.map((p) => `http://127.0.0.1:3000${p}`).sort(),
    );
    expect(responses).toHaveLength(paths.length);
    expect(responses.every((res) => res.bodyUsed)).toBe(true);
    expect(result.pages).toBe(paths.length);
    expect(result.failures).toBe(0);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0][0]).toContain('3');
    expect(log.mock.calls[1][0]).toMatch(/3 pages, 0 failures, [\d.]+ min/);
  });

  it('runs at most 2 requests at a time', async () => {
    const paths = Array.from({ length: 8 }, (_, i) => `/ru/product/p-${i}`);
    let inFlight = 0;
    let maxInFlight = 0;

    const fetchMock = vi.fn(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
      inFlight -= 1;
      return makeResponse(200);
    });

    await warmPages('http://127.0.0.1:3000', paths, {
      fetch: fetchMock,
      sleep: async () => {},
      log: () => {},
    });

    expect(fetchMock).toHaveBeenCalledTimes(paths.length);
    expect(maxInFlight).toBe(2);
  });

  it('rests as long as the page took, and 5s after errors', async () => {
    vi.useFakeTimers();
    try {
      const sleeps: number[] = [];
      const logs: string[] = [];

      const fetchMock = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/ok')) {
          vi.advanceTimersByTime(240);
          return makeResponse(200);
        }
        if (url.endsWith('/fail-fast')) {
          vi.advanceTimersByTime(50);
          return makeResponse(500);
        }
        if (url.endsWith('/fail-slow')) {
          vi.advanceTimersByTime(6200);
          throw new Error('socket hang up');
        }
        return makeResponse(200);
      });

      // Run one path at a time so the two lanes don't overlap on the fake clock.
      await warmPages('http://127.0.0.1:3000', ['/ok'], {
        fetch: fetchMock,
        sleep: async (ms: number) => {
          sleeps.push(ms);
        },
        log: (msg: string) => logs.push(msg),
      });
      await warmPages('http://127.0.0.1:3000', ['/fail-fast'], {
        fetch: fetchMock,
        sleep: async (ms: number) => {
          sleeps.push(ms);
        },
        log: (msg: string) => logs.push(msg),
      });
      await warmPages('http://127.0.0.1:3000', ['/fail-slow'], {
        fetch: fetchMock,
        sleep: async (ms: number) => {
          sleeps.push(ms);
        },
        log: (msg: string) => logs.push(msg),
      });

      expect(sleeps).toEqual([240, 5000, 6200]);
      expect(logs.some((line) => line.includes('/fail-fast'))).toBe(true);
      expect(logs.some((line) => line.includes('/fail-slow'))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up after 10 failures in a row, reset by success', async () => {
    const paths = Array.from({ length: 30 }, (_, i) => `/ru/product/p-${i}`);
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('p-0') || url.endsWith('p-5')) {
        throw new Error('ECONNREFUSED');
      }
      return makeResponse(503);
    });
    const logs: string[] = [];

    await expect(
      warmPages('http://127.0.0.1:3000', paths, {
        fetch: fetchMock,
        sleep: async () => {},
        log: (msg: string) => logs.push(msg),
      }),
    ).rejects.toThrow(/10/);

    // At most the sibling lane's in-flight request can finish alongside the 10th failure.
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(10);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(11);
    expect(logs[logs.length - 1]).toMatch(/pages, \d+ failures, [\d.]+ min/);

    // 9 failures, 1 success, then 9 more failures must not abort.
    let callCount = 0;
    const resetFetch = vi.fn(async () => {
      callCount += 1;
      return makeResponse(callCount === 10 ? 200 : 500);
    });
    const more = Array.from({ length: 19 }, (_, i) => `/ru/product/r-${i}`);
    const result = await warmPages('http://127.0.0.1:3000', more, {
      fetch: resetFetch,
      sleep: async () => {},
      log: () => {},
    });
    expect(result.pages).toBe(19);
    expect(result.failures).toBe(18);
  });

  it('stops on 10 404s in a row, tolerates 5 then ok', async () => {
    vi.useFakeTimers();
    try {
      const all404 = Array.from({ length: 20 }, (_, i) => `/ru/product/p-${i}`);
      const failSleeps: number[] = [];
      const failFetch = vi.fn(async () => {
        vi.advanceTimersByTime(30);
        return makeResponse(404);
      });

      await expect(
        warmPages('http://127.0.0.1:3000', all404, {
          fetch: failFetch,
          sleep: async (ms: number) => {
            failSleeps.push(ms);
          },
          log: () => {},
        }),
      ).rejects.toThrow(/10/);

      expect(failFetch.mock.calls.length).toBeGreaterThanOrEqual(10);
      expect(failFetch.mock.calls.length).toBeLessThanOrEqual(11);
      expect(failSleeps.every((ms) => ms >= 5000)).toBe(true);

      // One deleted product is 5 locales (5 404s), followed by healthy pages.
      const mixed = Array.from({ length: 10 }, (_, i) => `/ru/product/m-${i}`);
      const mixedSleeps: number[] = [];
      const logs: string[] = [];
      let count = 0;
      const mixedFetch = vi.fn(async () => {
        count += 1;
        vi.advanceTimersByTime(30);
        return makeResponse(count <= 5 ? 404 : 200);
      });

      const result = await warmPages('http://127.0.0.1:3000', mixed, {
        fetch: mixedFetch,
        sleep: async (ms: number) => {
          mixedSleeps.push(ms);
        },
        log: (msg: string) => logs.push(msg),
      });

      expect(result.pages).toBe(10);
      expect(result.failures).toBe(5);
      expect(mixedSleeps.filter((ms) => ms >= 5000)).toHaveLength(5);
      expect(logs.some((line) => line.includes('/ru/product/m-0'))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('logs progress every 500 pages', async () => {
    const paths = Array.from({ length: 1001 }, (_, i) => `/ru/product/p-${i}`);
    const logs: string[] = [];

    await warmPages('http://127.0.0.1:3000', paths, {
      fetch: async () => makeResponse(200),
      sleep: async () => {},
      log: (msg: string) => logs.push(msg),
    });

    // Start + 500 + 1000 + final = 4 lines.
    expect(logs).toHaveLength(4);
    expect(logs[1]).toContain('500/1001');
    expect(logs[2]).toContain('1000/1001');
    expect(logs[3]).toMatch(/1001 pages, 0 failures, [\d.]+ min/);
  });
});
