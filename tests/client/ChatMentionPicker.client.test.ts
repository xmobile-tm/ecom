// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import { PRODUCT_IMAGE_FALLBACK } from '@/pages/lib/mediaUrls';
import type { ChatOrderRef, ChatProductRef } from '@/pages/lib/types';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockUseUserContext = vi.fn();
vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => mockUseUserContext(),
}));

// eslint-disable-next-line import/first
import ChatMentionPicker from '@/pages/components/chat/ChatMentionPicker';
// eslint-disable-next-line import/first
import { renderWithProviders } from './helpers/renderWithProviders';

const makeOrder = (overrides: Partial<ChatOrderRef> = {}): ChatOrderRef => ({
  id: 'ord-1',
  orderNumber: '5501',
  status: 'IN_PROGRESS',
  totalPrice: '320.5',
  createdAt: '2026-12-20T10:00:00.000Z',
  productNames: [
    JSON.stringify({ en: 'Pixel 9', tk: 'Pixel 9' }),
    JSON.stringify({ en: 'Charger', tk: 'Zarýad' }),
  ],
  ...overrides,
});

const makeProduct = (
  overrides: Partial<ChatProductRef> = {},
): ChatProductRef => ({
  id: 'prod-1',
  slug: 'iphone-16-pro',
  name: JSON.stringify({ en: 'iPhone 16 Pro', ru: 'Айфон 16 Про' }),
  imgUrl: '/uploads/iphone16.webp',
  price: 1599.5,
  outOfStock: false,
  ...overrides,
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('ChatMentionPicker', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'user-1', grade: 'FREE', name: 'Customer' },
      accessToken: 'tok-customer',
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('opens on Orders tab by default, does not fetch products until Products tab is opened, and selects an order', async () => {
    const user = userEvent.setup();
    const order = makeOrder();
    const onSelectOrder = vi.fn();
    const onClose = vi.fn();

    const deferred = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(deferred.promise);

    renderWithProviders(
      createElement(ChatMentionPicker, {
        open: true,
        onClose,
        sessionId: 'sess-42',
        onSelectOrder,
        onSelectProduct: vi.fn(),
      }),
      { locale: 'en' },
    );

    expect(screen.getByText(enMessages.chatAttachMention)).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: enMessages.chatOrdersTab }),
    ).toHaveAttribute('aria-selected', 'true');
    expect(
      screen.getByRole('tab', { name: enMessages.products }),
    ).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('progressbar')).toBeInTheDocument();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/chat/orders?sessionId=sess-42',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer tok-customer' },
      }),
    );

    deferred.resolve({
      ok: true,
      json: async () => ({ success: true, data: [order] }),
    } as Response);

    const orderButton = await screen.findByRole('button', {
      name: /Order #5501/,
    });
    await user.click(orderButton);

    expect(onSelectOrder).toHaveBeenCalledWith(order);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('handles orders error + retry, empty orders, stale close/reopen, and session changes', async () => {
    const user = userEvent.setup();
    const reopenDeferred = createDeferred<Response>();

    fetchMock
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [] as ChatOrderRef[] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          data: [makeOrder({ id: 'ord-old', orderNumber: '7777' })],
        }),
      })
      .mockReturnValueOnce(reopenDeferred.promise);

    const onClose = vi.fn();
    const onSelectOrder = vi.fn();
    const onSelectProduct = vi.fn();

    const { rerender } = renderWithProviders(
      createElement(ChatMentionPicker, {
        open: true,
        onClose,
        sessionId: 'sess-retry',
        onSelectOrder,
        onSelectProduct,
      }),
      { locale: 'en' },
    );

    await waitFor(() => {
      expect(
        screen.getByText(enMessages.chatOrdersLoadFailed),
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: enMessages.tryAgain }));
    await waitFor(() => {
      expect(screen.getByText(enMessages.noOrdersFound)).toBeInTheDocument();
    });

    // Switch session: loads new order
    rerender(
      createElement(ChatMentionPicker, {
        open: true,
        onClose,
        sessionId: 'sess-2',
        onSelectOrder,
        onSelectProduct,
      }),
    );
    await waitFor(() => {
      expect(screen.getByText('Order #7777')).toBeInTheDocument();
    });

    // Closing clears orders immediately so they cannot flash on reopen
    rerender(
      createElement(ChatMentionPicker, {
        open: false,
        onClose,
        sessionId: 'sess-2',
        onSelectOrder,
        onSelectProduct,
      }),
    );
    expect(screen.queryByText('Order #7777')).not.toBeInTheDocument();

    rerender(
      createElement(ChatMentionPicker, {
        open: true,
        onClose,
        sessionId: 'sess-2',
        onSelectOrder,
        onSelectProduct,
      }),
    );
    expect(screen.queryByText('Order #7777')).not.toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();

    reopenDeferred.resolve({
      ok: true,
      json: async () => ({
        success: true,
        data: [makeOrder({ id: 'ord-new', orderNumber: '8888' })],
      }),
    } as Response);
    await waitFor(() => {
      expect(screen.getByText('Order #8888')).toBeInTheDocument();
    });
  });

  it('loads default products on first open of Products tab, shows product card states, and selects a product', async () => {
    const user = userEvent.setup();
    const inStockProduct = makeProduct();
    const outOfStockProduct = makeProduct({
      id: 'prod-2',
      slug: 'old-case',
      name: JSON.stringify({ en: 'Leather Case' }),
      imgUrl: null,
      price: 50,
      outOfStock: true,
    });
    const noPriceProduct = makeProduct({
      id: 'prod-3',
      slug: 'mystery-gadget',
      name: JSON.stringify({ en: 'Mystery Gadget' }),
      imgUrl: '/uploads/gadget.webp',
      price: null,
      outOfStock: false,
    });

    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [] as ChatOrderRef[] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          data: [inStockProduct, outOfStockProduct, noPriceProduct],
        }),
      });

    const onSelectProduct = vi.fn();
    const onClose = vi.fn();

    renderWithProviders(
      createElement(ChatMentionPicker, {
        open: true,
        onClose,
        sessionId: 'sess-1',
        onSelectOrder: vi.fn(),
        onSelectProduct,
      }),
      { locale: 'en' },
    );

    // Only orders fetched so far
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    await user.click(screen.getByRole('tab', { name: enMessages.products }));

    await waitFor(() => {
      expect(screen.getByText('iPhone 16 Pro')).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/chat/products?q=',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer tok-customer' },
      }),
    );

    // Verify product card contents: price, outOfStock replaces price, null price hides price
    expect(screen.getByText('1599.50 TMT')).toBeInTheDocument();
    expect(screen.getByText('Leather Case')).toBeInTheDocument();
    expect(screen.getByText(enMessages.outOfStock)).toBeInTheDocument();
    expect(screen.queryByText('50.00 TMT')).not.toBeInTheDocument();
    expect(screen.getByText('Mystery Gadget')).toBeInTheDocument();

    const img = screen.getByAltText('Leather Case') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(PRODUCT_IMAGE_FALLBACK);

    // Search input uses 16px font (no iOS zoom) and does not autofocus on coarse pointers
    const searchInput = screen.getByPlaceholderText(enMessages.search);
    expect(searchInput).not.toHaveFocus();
    expect(searchInput).toHaveStyle({ fontSize: '16px' });

    await user.click(screen.getByRole('button', { name: /iPhone 16 Pro/ }));
    expect(onSelectProduct).toHaveBeenCalledWith(inStockProduct);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('autofocuses product search input only on fine pointers', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query === '(pointer: fine)',
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as MediaQueryList,
    );

    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [] as ChatOrderRef[] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [] as ChatProductRef[] }),
      });

    renderWithProviders(
      createElement(ChatMentionPicker, {
        open: true,
        onClose: vi.fn(),
        sessionId: 'sess-1',
        onSelectOrder: vi.fn(),
        onSelectProduct: vi.fn(),
      }),
      { locale: 'en' },
    );

    await user.click(screen.getByRole('tab', { name: enMessages.products }));
    const searchInput = await screen.findByPlaceholderText(enMessages.search);
    expect(searchInput).toHaveFocus();
  });

  it('debounces product search by 300ms, dims old results while loading, and ignores out-of-order responses', async () => {
    vi.useFakeTimers();

    const defaultProd = makeProduct({
      id: 'prod-default',
      name: JSON.stringify({ en: 'Default Phone' }),
    });
    const staleDeferred = createDeferred<Response>();
    const freshDeferred = createDeferred<Response>();

    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [] as ChatOrderRef[] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [defaultProd] }),
      })
      .mockReturnValueOnce(staleDeferred.promise)
      .mockReturnValueOnce(freshDeferred.promise);

    renderWithProviders(
      createElement(ChatMentionPicker, {
        open: true,
        onClose: vi.fn(),
        sessionId: 'sess-1',
        onSelectOrder: vi.fn(),
        onSelectProduct: vi.fn(),
      }),
      { locale: 'en' },
    );

    // Flush orders fetch
    await act(async () => {
      await Promise.resolve();
    });

    // Switch to Products tab -> immediate default fetch
    fireEvent.click(screen.getByRole('tab', { name: enMessages.products }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('Default Phone')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(enMessages.search);

    // Type query 1 ("sam"): should not fetch before 300ms, and keeps old results dimmed
    fireEvent.change(searchInput, { target: { value: 'sam' } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Default Phone')).toBeInTheDocument();
    const listContainer = screen
      .getByText('Default Phone')
      .closest('[data-loading="true"]');
    expect(listContainer).not.toBeNull();
    expect(listContainer).toHaveStyle({ opacity: '0.5' });

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/chat/products?q=sam',
      expect.objectContaining({ method: 'GET' }),
    );

    // Type query 2 ("samsung") while query 1 is still pending
    fireEvent.change(searchInput, { target: { value: 'samsung' } });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/chat/products?q=samsung',
      expect.objectContaining({ method: 'GET' }),
    );

    // Newer response ("samsung") resolves first
    await act(async () => {
      freshDeferred.resolve({
        ok: true,
        json: async () => ({
          success: true,
          data: [
            makeProduct({
              id: 'prod-fresh',
              name: JSON.stringify({ en: 'Samsung S25 Ultra' }),
            }),
          ],
        }),
      } as Response);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('Samsung S25 Ultra')).toBeInTheDocument();

    // Older response ("sam") arrives out of order -> must be ignored
    await act(async () => {
      staleDeferred.resolve({
        ok: true,
        json: async () => ({
          success: true,
          data: [
            makeProduct({
              id: 'prod-stale',
              name: JSON.stringify({ en: 'Stale Sam Result' }),
            }),
          ],
        }),
      } as Response);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('Samsung S25 Ultra')).toBeInTheDocument();
    expect(screen.queryByText('Stale Sam Result')).not.toBeInTheDocument();
  });

  it('handles product load error + retry, empty state, and resets search text and results on close', async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [] as ChatOrderRef[] }),
      })
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [] as ChatProductRef[] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [] as ChatOrderRef[] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          data: [
            makeProduct({
              id: 'prod-fresh-open',
              name: JSON.stringify({ en: 'Fresh Open Phone' }),
            }),
          ],
        }),
      });

    const onClose = vi.fn();
    const { rerender } = renderWithProviders(
      createElement(ChatMentionPicker, {
        open: true,
        onClose,
        sessionId: 'sess-1',
        onSelectOrder: vi.fn(),
        onSelectProduct: vi.fn(),
      }),
      { locale: 'en' },
    );

    await user.click(screen.getByRole('tab', { name: enMessages.products }));
    await waitFor(() => {
      expect(
        screen.getByText(enMessages.chatProductsLoadFailed),
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: enMessages.tryAgain }));
    await waitFor(() => {
      expect(screen.getByText(enMessages.noProductsFound)).toBeInTheDocument();
    });

    const searchInput = screen.getByPlaceholderText(enMessages.search);
    fireEvent.change(searchInput, { target: { value: 'typed query' } });
    expect((searchInput as HTMLInputElement).value).toBe('typed query');

    // Close and reopen: resets to Orders tab, clears search text and old product results
    rerender(
      createElement(ChatMentionPicker, {
        open: false,
        onClose,
        sessionId: 'sess-1',
        onSelectOrder: vi.fn(),
        onSelectProduct: vi.fn(),
      }),
    );
    rerender(
      createElement(ChatMentionPicker, {
        open: true,
        onClose,
        sessionId: 'sess-1',
        onSelectOrder: vi.fn(),
        onSelectProduct: vi.fn(),
      }),
    );

    expect(
      screen.getByRole('tab', { name: enMessages.chatOrdersTab }),
    ).toHaveAttribute('aria-selected', 'true');

    await user.click(screen.getByRole('tab', { name: enMessages.products }));
    const freshSearchInput = await screen.findByPlaceholderText(
      enMessages.search,
    );
    expect((freshSearchInput as HTMLInputElement).value).toBe('');
    await waitFor(() => {
      expect(screen.getByText('Fresh Open Phone')).toBeInTheDocument();
    });
  });

  it('does not fetch default products when switching tabs while a typed query is debounced or in flight before first load', async () => {
    vi.useFakeTimers();

    const initialDefaultDeferred = createDeferred<Response>();
    const samDeferred = createDeferred<Response>();

    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [] as ChatOrderRef[] }),
      })
      .mockReturnValueOnce(initialDefaultDeferred.promise)
      .mockReturnValueOnce(samDeferred.promise);

    renderWithProviders(
      createElement(ChatMentionPicker, {
        open: true,
        onClose: vi.fn(),
        sessionId: 'sess-1',
        onSelectOrder: vi.fn(),
        onSelectProduct: vi.fn(),
      }),
      { locale: 'en' },
    );

    // Switch to Products tab -> starts initial default fetch (still pending)
    fireEvent.click(screen.getByRole('tab', { name: enMessages.products }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/chat/products?q=',
      expect.objectContaining({ method: 'GET' }),
    );

    // Type "sam" before initial load resolves -> cancels default fetch, debounces "sam"
    const searchInput = screen.getByPlaceholderText(enMessages.search);
    fireEvent.change(searchInput, { target: { value: 'sam' } });

    // Switch to Orders and back to Products while "sam" is debounced: must NOT fetch default list
    fireEvent.click(
      screen.getByRole('tab', { name: enMessages.chatOrdersTab }),
    );
    fireEvent.click(screen.getByRole('tab', { name: enMessages.products }));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Debounce fires -> fetches "sam"
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/chat/products?q=sam',
      expect.objectContaining({ method: 'GET' }),
    );

    // Switch to Orders and back while "sam" is in flight: must NOT start a duplicate or default fetch
    fireEvent.click(
      screen.getByRole('tab', { name: enMessages.chatOrdersTab }),
    );
    fireEvent.click(screen.getByRole('tab', { name: enMessages.products }));
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Resolve "sam" -> results match the text in the field
    await act(async () => {
      samDeferred.resolve({
        ok: true,
        json: async () => ({
          success: true,
          data: [
            makeProduct({
              id: 'prod-sam',
              name: JSON.stringify({ en: 'Samsung Galaxy' }),
            }),
          ],
        }),
      } as Response);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      (screen.getByPlaceholderText(enMessages.search) as HTMLInputElement)
        .value,
    ).toBe('sam');
    expect(screen.getByText('Samsung Galaxy')).toBeInTheDocument();
  });

  it('refetches the current search text when accessToken changes before the first load completes', async () => {
    vi.useFakeTimers();

    const initialDefaultDeferred = createDeferred<Response>();
    const refreshedSamDeferred = createDeferred<Response>();

    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [] as ChatOrderRef[] }),
      })
      .mockReturnValueOnce(initialDefaultDeferred.promise)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [] as ChatOrderRef[] }),
      })
      .mockReturnValueOnce(refreshedSamDeferred.promise);

    const props = {
      open: true,
      onClose: vi.fn(),
      sessionId: 'sess-1',
      onSelectOrder: vi.fn(),
      onSelectProduct: vi.fn(),
    };

    const { rerender } = renderWithProviders(
      createElement(ChatMentionPicker, props),
      { locale: 'en' },
    );

    // Switch to Products tab (initial default fetch still pending) and type "sam"
    fireEvent.click(screen.getByRole('tab', { name: enMessages.products }));
    const searchInput = screen.getByPlaceholderText(enMessages.search);
    fireEvent.change(searchInput, { target: { value: 'sam' } });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Access token refreshes before the first load completes
    mockUseUserContext.mockReturnValue({
      user: { id: 'user-1', grade: 'FREE', name: 'Customer' },
      accessToken: 'tok-refreshed',
    });
    rerender(createElement(ChatMentionPicker, props));

    const productCallsAfterRefresh = fetchMock.mock.calls.filter(([url]) =>
      String(url).startsWith('/api/chat/products'),
    );
    expect(productCallsAfterRefresh).toHaveLength(2);
    expect(productCallsAfterRefresh[1][0]).toBe('/api/chat/products?q=sam');
    expect(productCallsAfterRefresh[1][1]).toEqual(
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer tok-refreshed' },
      }),
    );

    // Advancing past the old debounce window must not fire a stale request with the old token
    act(() => {
      vi.advanceTimersByTime(400);
    });
    const productCallsAfterTimer = fetchMock.mock.calls.filter(([url]) =>
      String(url).startsWith('/api/chat/products'),
    );
    expect(productCallsAfterTimer).toHaveLength(2);

    await act(async () => {
      refreshedSamDeferred.resolve({
        ok: true,
        json: async () => ({
          success: true,
          data: [
            makeProduct({
              id: 'prod-sam-tok2',
              name: JSON.stringify({ en: 'Samsung Refreshed' }),
            }),
          ],
        }),
      } as Response);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('Samsung Refreshed')).toBeInTheDocument();
  });

  it('does not render an order search field when searchOrders is false', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, data: [makeOrder()] }),
    });

    renderWithProviders(
      createElement(ChatMentionPicker, {
        open: true,
        onClose: vi.fn(),
        sessionId: 'sess-no-search',
        onSelectOrder: vi.fn(),
        onSelectProduct: vi.fn(),
        searchOrders: false,
      }),
      { locale: 'en' },
    );

    await waitFor(() => {
      expect(screen.getByText('Order #5501')).toBeInTheDocument();
    });
    expect(
      screen.queryByRole('textbox', { name: enMessages.search }),
    ).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/chat/orders?sessionId=sess-no-search',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('when searchOrders is true, loads newest orders immediately, debounces search, aborts previous request, dims old results, and ignores out-of-order responses', async () => {
    vi.useFakeTimers();

    const initialDeferred = createDeferred<Response>();
    const staleDeferred = createDeferred<Response>();
    const freshDeferred = createDeferred<Response>();
    const clearDeferred = createDeferred<Response>();

    fetchMock
      .mockReturnValueOnce(initialDeferred.promise)
      .mockReturnValueOnce(staleDeferred.promise)
      .mockReturnValueOnce(freshDeferred.promise)
      .mockReturnValueOnce(clearDeferred.promise);

    renderWithProviders(
      createElement(ChatMentionPicker, {
        open: true,
        onClose: vi.fn(),
        sessionId: 'staff-group',
        onSelectOrder: vi.fn(),
        onSelectProduct: vi.fn(),
        searchOrders: true,
      }),
      { locale: 'en' },
    );

    // First load shows spinner and fetches newest orders without q param
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/chat/orders?sessionId=staff-group',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer tok-customer' },
      }),
    );

    const searchInput = screen.getByRole('textbox', {
      name: enMessages.search,
    });
    expect(searchInput).toHaveStyle({ fontSize: '16px' });

    await act(async () => {
      initialDeferred.resolve({
        ok: true,
        json: async () => ({
          success: true,
          data: [makeOrder({ id: 'ord-init', orderNumber: '1001' })],
        }),
      } as Response);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('Order #1001')).toBeInTheDocument();

    // Type query 1 with surrounding whitespace -> debounced 300ms, previous results stay dimmed
    fireEvent.change(searchInput, { target: { value: '  ali & co  ' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    const dimmedList = screen
      .getByText('Order #1001')
      .closest('[data-loading="true"]');
    expect(dimmedList).not.toBeNull();
    expect(dimmedList).toHaveStyle({ opacity: '0.5' });

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/chat/orders?sessionId=staff-group&q=ali%20%26%20co',
      expect.objectContaining({ method: 'GET' }),
    );
    const staleSignal = (fetchMock.mock.calls[1][1] as RequestInit)
      .signal as AbortSignal;
    expect(staleSignal.aborted).toBe(false);

    // Type query 2 while query 1 is still in flight -> aborts query 1
    fireEvent.change(searchInput, { target: { value: '5509' } });
    expect(staleSignal.aborted).toBe(true);

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/chat/orders?sessionId=staff-group&q=5509',
      expect.objectContaining({ method: 'GET' }),
    );

    // Newer response resolves first
    await act(async () => {
      freshDeferred.resolve({
        ok: true,
        json: async () => ({
          success: true,
          data: [makeOrder({ id: 'ord-fresh', orderNumber: '5509' })],
        }),
      } as Response);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('Order #5509')).toBeInTheDocument();

    // Stale response arrives out of order -> ignored
    await act(async () => {
      staleDeferred.resolve({
        ok: true,
        json: async () => ({
          success: true,
          data: [makeOrder({ id: 'ord-stale', orderNumber: '9999' })],
        }),
      } as Response);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('Order #5509')).toBeInTheDocument();
    expect(screen.queryByText('Order #9999')).not.toBeInTheDocument();

    // Clearing to whitespace omits q from the URL
    fireEvent.change(searchInput, { target: { value: '   ' } });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/chat/orders?sessionId=staff-group',
      expect.objectContaining({ method: 'GET' }),
    );

    await act(async () => {
      clearDeferred.resolve({
        ok: true,
        json: async () => ({
          success: true,
          data: [makeOrder({ id: 'ord-reset', orderNumber: '1002' })],
        }),
      } as Response);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('Order #1002')).toBeInTheDocument();
  });

  it('retries order search with the current query and resets query and results on close or session change', async () => {
    vi.useFakeTimers();

    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          data: [makeOrder({ id: 'ord-1', orderNumber: '1111' })],
        }),
      })
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          data: [makeOrder({ id: 'ord-2', orderNumber: '2222' })],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          data: [makeOrder({ id: 'ord-3', orderNumber: '3333' })],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          data: [makeOrder({ id: 'ord-4', orderNumber: '4444' })],
        }),
      });

    const onClose = vi.fn();
    const onSelectOrder = vi.fn();
    const onSelectProduct = vi.fn();

    const { rerender } = renderWithProviders(
      createElement(ChatMentionPicker, {
        open: true,
        onClose,
        sessionId: 'staff-group',
        onSelectOrder,
        onSelectProduct,
        searchOrders: true,
      }),
      { locale: 'en' },
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('Order #1111')).toBeInTheDocument();

    const searchInput = screen.getByRole('textbox', {
      name: enMessages.search,
    });
    fireEvent.change(searchInput, { target: { value: '  2222  ' } });

    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      screen.getByText(enMessages.chatOrdersLoadFailed),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/chat/orders?sessionId=staff-group&q=2222',
      expect.objectContaining({ method: 'GET' }),
    );

    // Try again repeats the current trimmed query
    fireEvent.click(screen.getByRole('button', { name: enMessages.tryAgain }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/chat/orders?sessionId=staff-group&q=2222',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(screen.getByText('Order #2222')).toBeInTheDocument();

    // Changing session resets query and results and loads new session without q
    rerender(
      createElement(ChatMentionPicker, {
        open: true,
        onClose,
        sessionId: 'sess-other',
        onSelectOrder,
        onSelectProduct,
        searchOrders: true,
      }),
    );
    expect(
      (
        screen.getByRole('textbox', {
          name: enMessages.search,
        }) as HTMLInputElement
      ).value,
    ).toBe('');
    expect(screen.queryByText('Order #2222')).not.toBeInTheDocument();

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/chat/orders?sessionId=sess-other',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(screen.getByText('Order #3333')).toBeInTheDocument();

    // Type again, then close and reopen -> resets query and results
    fireEvent.change(screen.getByRole('textbox', { name: enMessages.search }), {
      target: { value: 'typed-before-close' },
    });

    rerender(
      createElement(ChatMentionPicker, {
        open: false,
        onClose,
        sessionId: 'sess-other',
        onSelectOrder,
        onSelectProduct,
        searchOrders: true,
      }),
    );
    expect(screen.queryByText('Order #3333')).not.toBeInTheDocument();

    rerender(
      createElement(ChatMentionPicker, {
        open: true,
        onClose,
        sessionId: 'sess-other',
        onSelectOrder,
        onSelectProduct,
        searchOrders: true,
      }),
    );
    expect(
      (
        screen.getByRole('textbox', {
          name: enMessages.search,
        }) as HTMLInputElement
      ).value,
    ).toBe('');

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/chat/orders?sessionId=sess-other',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(screen.getByText('Order #4444')).toBeInTheDocument();
  });
});
