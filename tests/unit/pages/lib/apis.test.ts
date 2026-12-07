import {
  fetchCategories,
  fetchColors,
  fetchProductFeed,
} from '@/pages/lib/apis';
import { afterEach, describe, expect, it, vi } from 'vitest';

const respond = (data: unknown) =>
  ({ json: async () => ({ success: true, data }) }) as Response;

describe('shared reference requests', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('gives concurrent callers one request', async () => {
    const fetchMock = vi.fn(async () => respond([{ id: 'c1' }]));
    vi.stubGlobal('fetch', fetchMock);

    const [first, second] = await Promise.all([fetchColors(), fetchColors()]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first).toEqual([{ id: 'c1' }]);
    expect(second).toBe(first);
  });

  it('asks the server again once the request has settled', async () => {
    const fetchMock = vi.fn(async () => respond([]));
    vi.stubGlobal('fetch', fetchMock);

    await fetchColors();
    await fetchColors();

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('asks again after a failed request', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(respond([{ id: 'root' }]));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchCategories()).rejects.toThrow('offline');
    await expect(fetchCategories()).resolves.toMatchObject({
      data: [{ id: 'root' }],
    });
  });
});

describe('fetchProductFeed', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const feedFetch = () =>
    vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
      respond({ products: [], nextCursor: null }),
    );
  type FetchMock = ReturnType<typeof feedFetch>;
  const paramsOf = (fetchMock: FetchMock) => {
    const url = new URL(String(fetchMock.mock.calls[0][0]), 'http://x');
    expect(url.pathname).toBe('/api/product/feed');
    return url.searchParams;
  };

  it('sends the shopper’s filters only as part of the list it continues', async () => {
    const fetchMock = feedFetch();
    vi.stubGlobal('fetch', fetchMock);

    await fetchProductFeed(
      {
        anchorCategoryId: 'phones',
        continues: {
          categoryIds: ['phones', 'tablets'],
          searchKeyword: 'iphone 15',
          sale: true,
          recommended: true,
          brandIds: ['b1', 'b2'],
          colors: ['black'],
          minPrice: '100',
          maxPrice: '900',
        },
        excludeIds: ['p1', 'p2'],
      },
      { cursor: '2.40', locale: 'tk' },
    );

    const params = paramsOf(fetchMock);
    expect(params.get('anchorCategoryId')).toBe('phones');
    expect(params.get('cursor')).toBe('2.40');
    expect(params.get('locale')).toBe('tk');
    expect(params.getAll('x.categoryIds')).toEqual(['phones', 'tablets']);
    expect(params.get('x.searchKeyword')).toBe('iphone 15');
    expect(params.get('x.sale')).toBe('1');
    expect(params.get('x.recommended')).toBe('1');
    expect(params.getAll('x.brandIds')).toEqual(['b1', 'b2']);
    expect(params.getAll('x.colors')).toEqual(['black']);
    expect(params.get('x.minPrice')).toBe('100');
    expect(params.get('x.maxPrice')).toBe('900');
    expect(params.getAll('excludeIds')).toEqual(['p1', 'p2']);
    // Nothing narrows the feed itself, and it has no sort of its own.
    ['brandIds', 'colors', 'minPrice', 'maxPrice', 'sale', 'sortBy'].forEach(
      (key) => expect(params.has(key)).toBe(false),
    );
  });

  it('leaves out what isn’t set, and sends a staff token as a bearer', async () => {
    const fetchMock = feedFetch();
    vi.stubGlobal('fetch', fetchMock);

    await fetchProductFeed({}, { staffToken: 'tok' });

    expect([...paramsOf(fetchMock).keys()]).toEqual([]);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer tok',
    );
  });

  it('throws the API’s message when it fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({
            json: async () => ({ success: false, message: 'Invalid cursor' }),
          }) as Response,
      ),
    );
    await expect(fetchProductFeed({}, { cursor: 'x' })).rejects.toThrow(
      'Invalid cursor',
    );
  });
});
