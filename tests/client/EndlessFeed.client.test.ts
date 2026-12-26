// @vitest-environment jsdom

import EndlessFeed, { FEED_CHUNK_SIZE } from '@/pages/components/EndlessFeed';
import type { ProductFeedRequest } from '@/pages/lib/apis';
import { clearFeedSnapshots } from '@/pages/lib/hooks/useEndlessFeed';
import { act, fireEvent, screen, within } from '@testing-library/react';
import mockRouter from 'next-router-mock';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const { fetchProductFeed } = vi.hoisted(() => ({
  fetchProductFeed: vi.fn(),
}));
vi.mock('@/pages/lib/apis', () => ({ fetchProductFeed }));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({ user: null as null }),
}));

// The sentinel's own behaviour is covered by its hook; here it is a handle on
// the loadMore the feed passes it.
const sentinel = vi.hoisted(() => ({
  last: null as null | { loadMore: () => void; enabled: boolean },
  /** `enabled` on every render so far. */
  enabled: [] as boolean[],
}));
vi.mock('@/pages/lib/hooks/useLoadMoreSentinel', () => ({
  useLoadMoreSentinel: (args: { loadMore: () => void; enabled: boolean }) => {
    sentinel.last = args;
    sentinel.enabled.push(args.enabled);
  },
}));

vi.mock('@/pages/components/ProductCard', () => ({
  default: ({
    product,
    source,
  }: {
    product?: { id: string; name: string };
    source?: string;
  }) =>
    product
      ? createElement(
          'div',
          { 'data-testid': 'card', 'data-source': source },
          product.name,
        )
      : null,
}));

// Chunks watch themselves with an IntersectionObserver; this one lets a test
// move a chunk out of and back into range.
type Callback = (entries: { isIntersecting: boolean }[]) => void;
const observers = new Map<Element, Callback>();
class FakeObserver {
  private callback: Callback;

  constructor(callback: Callback) {
    this.callback = callback;
  }

  observe(node: Element) {
    observers.set(node, this.callback);
  }

  disconnect() {
    [...observers.entries()].forEach(([node, cb]) => {
      if (cb === this.callback) observers.delete(node);
    });
  }
}

const products = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${i}`,
    name: `${prefix}${i}`,
  }));
const page = (items: { id: string }[], nextCursor: string | null) => ({
  products: items,
  nextCursor,
});

const request: ProductFeedRequest = { anchorCategoryId: 'phones' };

/** Answers the platform's media queries. */
function setScreen(screenType: 'mobile' | 'web') {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches:
          (screenType === 'mobile' && query.includes('max-width')) ||
          (screenType === 'web' && query.includes('min-width')),
        media: query,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
}

/** Lays the grids out with this many columns (jsdom has no layout). */
function setColumns(count: number) {
  const original = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((node, pseudo) => {
    const style = original(node, pseudo);
    Object.defineProperty(style, 'gridTemplateColumns', {
      configurable: true,
      value: Array(count).fill('230.5px').join(' '),
    });
    return style;
  });
}

function renderFeed(props: Partial<Parameters<typeof EndlessFeed>[0]> = {}) {
  return renderWithProviders(
    createElement(EndlessFeed, { request, ...props }),
    { locale: 'en' },
  );
}

async function loadPage() {
  await act(async () => {
    sentinel.last?.loadMore();
  });
}

describe('EndlessFeed', () => {
  beforeEach(() => {
    fetchProductFeed.mockReset();
    clearFeedSnapshots();
    observers.clear();
    sentinel.last = null;
    sentinel.enabled = [];
    mockRouter.setCurrentUrl('/category/phones');
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    setScreen('mobile');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders nothing while the request is null', () => {
    const { container } = renderFeed({ request: null });
    expect(container).toBeEmptyDOMElement();
    expect(sentinel.last?.enabled).toBe(false);
  });

  it.each(['web', 'mobile'] as const)(
    'waits while hydrating, when the layout is only a guess (%s)',
    (screenType) => {
      setScreen(screenType);
      // The server rendered nothing for the feed, so an empty box matches.
      const container = document.body.appendChild(
        document.createElement('div'),
      );
      renderWithProviders(createElement(EndlessFeed, { request }), {
        container,
        hydrate: true,
      });
      expect(sentinel.enabled[0]).toBe(false);
      expect(sentinel.enabled.at(-1)).toBe(true);
    },
  );

  it('loads on a computer', async () => {
    setScreen('web');
    fetchProductFeed.mockResolvedValueOnce(page(products('a', 20), '1.0'));
    renderFeed();
    expect(sentinel.last?.enabled).toBe(true);
    await loadPage();
    expect(
      screen.getByRole('heading', { name: 'You might also like' }),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId('card')).toHaveLength(20);
  });

  it.each([3, 6, 7])(
    'leaves no gap in a %i-column grid until the end',
    async (columns) => {
      setScreen('web');
      setColumns(columns);
      fetchProductFeed
        .mockResolvedValueOnce(page(products('a', 20), '1.0'))
        .mockResolvedValueOnce(page(products('b', 20), '2.0'))
        .mockResolvedValueOnce(page(products('c', 5), null));
      renderFeed();
      const chunkSizes = () =>
        screen
          .getAllByTestId('feed-chunk')
          .map((chunk) => within(chunk).getAllByTestId('card').length);

      await loadPage();
      chunkSizes().forEach((size) => expect(size % columns).toBe(0));
      await loadPage();
      chunkSizes().forEach((size) => expect(size % columns).toBe(0));
      expect(screen.getAllByTestId('card').length).toBeGreaterThan(
        40 - columns,
      );

      // The end: whatever was held back shows, in order and once.
      await loadPage();
      expect(
        screen.getAllByTestId('card').map((card) => card.textContent),
      ).toEqual(
        [...products('a', 20), ...products('b', 20), ...products('c', 5)].map(
          ({ id }) => id,
        ),
      );
      chunkSizes()
        .slice(0, -1)
        .forEach((size) => expect(size % columns).toBe(0));
    },
  );

  it('marks where the list ended only when given the text', () => {
    renderFeed({ endOfResultsText: 'That’s all that matched' });
    expect(screen.getByTestId('feed-end-of-results')).toHaveTextContent(
      'That’s all that matched',
    );
  });

  it('has no end-of-results line without the text', () => {
    renderFeed();
    expect(screen.queryByTestId('feed-end-of-results')).not.toBeInTheDocument();
  });

  it('shows its title only once there are products', async () => {
    fetchProductFeed.mockResolvedValueOnce(page(products('a', 2), '0.2'));
    renderFeed();
    expect(
      screen.queryByRole('heading', { name: 'You might also like' }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('feed-sentinel')).toBeInTheDocument();
    expect(sentinel.last?.enabled).toBe(true);

    await loadPage();
    expect(
      screen.getByRole('heading', { name: 'You might also like' }),
    ).toBeInTheDocument();
  });

  it('renders the products in chunks of 20, tagged as feed cards', async () => {
    fetchProductFeed
      .mockResolvedValueOnce(page(products('a', 20), '1.0'))
      .mockResolvedValueOnce(page(products('b', 20), '2.0'))
      .mockResolvedValueOnce(page(products('c', 5), null));
    renderFeed();
    await loadPage();
    await loadPage();
    await loadPage();

    const chunks = screen.getAllByTestId('feed-chunk');
    expect(FEED_CHUNK_SIZE).toBe(20);
    expect(chunks.map((c) => within(c).getAllByTestId('card').length)).toEqual([
      20, 20, 5,
    ]);
    screen
      .getAllByTestId('card')
      .forEach((card) => expect(card).toHaveAttribute('data-source', 'feed'));
  });

  it('collapses a chunk out of range to its height, and brings it back without a request', async () => {
    fetchProductFeed
      .mockResolvedValueOnce(page(products('a', 20), '1.0'))
      .mockResolvedValueOnce(page(products('b', 20), '2.0'));
    renderFeed();
    await loadPage();
    await loadPage();
    const [first] = screen.getAllByTestId('feed-chunk');
    vi.spyOn(first, 'getBoundingClientRect').mockReturnValue({
      height: 1800,
    } as DOMRect);

    act(() => observers.get(first)?.([{ isIntersecting: false }]));
    expect(first).toHaveAttribute('data-collapsed', 'true');
    expect(first.style.height).toBe('1800px');
    expect(within(first).queryAllByTestId('card')).toHaveLength(0);
    expect(screen.getAllByTestId('card')).toHaveLength(20);

    // A second out-of-range report keeps the height measured with the cards.
    vi.spyOn(first, 'getBoundingClientRect').mockReturnValue({
      height: 0,
    } as DOMRect);
    act(() => observers.get(first)?.([{ isIntersecting: false }]));
    expect(first.style.height).toBe('1800px');

    act(() => observers.get(first)?.([{ isIntersecting: true }]));
    expect(first).not.toHaveAttribute('data-collapsed');
    expect(within(first).getAllByTestId('card')).toHaveLength(20);
    expect(fetchProductFeed).toHaveBeenCalledTimes(2);
  });

  it('does not collapse a chunk it could not measure', async () => {
    fetchProductFeed.mockResolvedValueOnce(page(products('a', 4), '0.4'));
    renderFeed();
    await loadPage();
    const [chunk] = screen.getAllByTestId('feed-chunk');
    act(() => observers.get(chunk)?.([{ isIntersecting: false }]));
    expect(chunk).not.toHaveAttribute('data-collapsed');
    expect(within(chunk).getAllByTestId('card')).toHaveLength(4);
  });

  it('ends with the end card and a way back to the top', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    fetchProductFeed.mockResolvedValueOnce(page(products('a', 3), null));
    renderFeed();
    await loadPage();

    expect(screen.getByTestId('feed-end')).toHaveTextContent(
      'You’ve seen everything',
    );
    expect(screen.queryByTestId('feed-sentinel')).not.toBeInTheDocument();
    expect(sentinel.last?.enabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Back to top' }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });

  it('shows the end card when nothing was left to suggest', async () => {
    fetchProductFeed.mockResolvedValueOnce(page([], null));
    renderFeed({ endOfResultsText: 'That’s all that matched' });
    await loadPage();
    expect(screen.getByTestId('feed-end')).toBeInTheDocument();
    expect(screen.getByTestId('feed-end-of-results')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'You might also like' }),
    ).not.toBeInTheDocument();
  });

  it('hides the whole section when empty if asked to', async () => {
    fetchProductFeed.mockResolvedValueOnce(page([], null));
    renderFeed({ hideWhenEmpty: true });
    expect(screen.getByTestId('endless-feed')).toBeInTheDocument();
    await loadPage();
    expect(screen.queryByTestId('endless-feed')).not.toBeInTheDocument();
  });

  it('keeps the section when hideWhenEmpty but products came', async () => {
    fetchProductFeed.mockResolvedValueOnce(page(products('a', 1), null));
    renderFeed({ hideWhenEmpty: true });
    await loadPage();
    expect(screen.getByTestId('endless-feed')).toBeInTheDocument();
    expect(screen.getByTestId('feed-end')).toBeInTheDocument();
  });

  it('offers Try again after a failed page', async () => {
    fetchProductFeed
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(page(products('a', 2), null));
    renderFeed();
    await loadPage();

    expect(screen.getByTestId('feed-error')).toHaveTextContent(
      "Couldn't load the results",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(screen.queryByTestId('feed-error')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('card')).toHaveLength(2);
  });
});
