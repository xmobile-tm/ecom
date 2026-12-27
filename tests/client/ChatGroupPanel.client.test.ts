// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import { STAFF_GROUP_SESSION_ID } from '@/lib/staffGroupChat';
import type {
  ChatGroupInfo,
  ChatMessage,
  ChatOrderRef,
  ChatProductRef,
} from '@/pages/lib/types';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockUseUserContext = vi.hoisted(() => vi.fn());
const mockUseChatContext = vi.hoisted(() => vi.fn());

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => mockUseUserContext(),
}));

vi.mock('@/pages/lib/ChatContext', () => ({
  useChatContext: () => mockUseChatContext(),
}));

// eslint-disable-next-line import/first
import ChatGroupPanel from '@/pages/components/chat/ChatGroupPanel';
// eslint-disable-next-line import/first
import { renderWithProviders } from './helpers/renderWithProviders';

const makeOrder = (
  id: string,
  orderNumber: string,
  overrides: Partial<ChatOrderRef> = {},
): ChatOrderRef => ({
  id,
  orderNumber,
  status: 'IN_PROGRESS',
  totalPrice: '320.5',
  createdAt: '2026-12-20T10:00:00.000Z',
  productNames: [JSON.stringify({ en: 'Pixel 9', tk: 'Pixel 9' })],
  ...overrides,
});

const makeProduct = (
  id: string,
  slug: string,
  enName: string,
  overrides: Partial<ChatProductRef> = {},
): ChatProductRef => ({
  id,
  slug,
  name: JSON.stringify({ en: enName, tk: enName }),
  imgUrl: `/uploads/${slug}.webp`,
  price: 250,
  outOfStock: false,
  ...overrides,
});

const makeMessage = (overrides: Partial<ChatMessage> = {}): ChatMessage => ({
  type: 'message',
  sessionId: STAFF_GROUP_SESSION_ID,
  senderId: 'admin-2',
  senderRole: 'ADMIN',
  content: 'Check this',
  messageId: 'm-1',
  status: 'sent',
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

describe('ChatGroupPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-me', grade: 'ADMIN', name: 'Aygul' },
      accessToken: 'tok-admin',
    });
    mockUseChatContext.mockReturnValue({
      isConnected: true,
      onlineUserIds: new Set<string>(['admin-2', 'admin-3']),
      messages: [],
    });
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('orders online members first then alphabetically, marks viewer with You, and renders status text with dots', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const deferred = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(deferred.promise);

    const payload: ChatGroupInfo = {
      members: [
        { id: 'admin-4', name: 'Zeynep' },
        { id: 'admin-2', name: 'Mehmet' },
        { id: 'admin-3', name: 'Aman' },
        { id: 'admin-me', name: 'Aygul' },
        { id: 'admin-5', name: 'Begench' },
      ],
      orders: [],
      products: [],
    };

    const { container } = renderWithProviders(
      createElement(ChatGroupPanel, { onClose }),
      { locale: 'en' },
    );

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/chat/group',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer tok-admin' },
      }),
    );

    await act(async () => {
      deferred.resolve({
        ok: true,
        json: async () => ({ success: true, data: payload }),
      } as Response);
    });

    expect(
      await screen.findByRole('heading', { name: enMessages.chatGroupMembers }),
    ).toBeInTheDocument();

    const rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      `Aman${enMessages.chatOnline}`,
      `Mehmet${enMessages.chatOnline}`,
      `Aygul (${enMessages.chatYou})${enMessages.chatOffline}`,
      `Begench${enMessages.chatOffline}`,
      `Zeynep${enMessages.chatOffline}`,
    ]);

    expect(
      container.querySelectorAll('[data-presence-dot="true"]'),
    ).toHaveLength(5);

    await user.click(screen.getByRole('button', { name: enMessages.close }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows Connecting once under the heading with no per-person status or dots when disconnected', async () => {
    mockUseChatContext.mockReturnValue({
      isConnected: false,
      onlineUserIds: new Set<string>(['admin-2']),
      messages: [],
    });

    const payload: ChatGroupInfo = {
      members: [
        { id: 'admin-2', name: 'Mehmet' },
        { id: 'admin-me', name: 'Aygul' },
      ],
      orders: [],
      products: [],
    };
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, data: payload }),
    });

    const { container } = renderWithProviders(createElement(ChatGroupPanel), {
      locale: 'en',
    });

    expect(
      await screen.findByText(enMessages.chatConnecting),
    ).toBeInTheDocument();
    expect(screen.getAllByText(enMessages.chatConnecting)).toHaveLength(1);
    expect(screen.queryByText(enMessages.chatOnline)).toBeNull();
    expect(screen.queryByText(enMessages.chatOffline)).toBeNull();
    expect(
      container.querySelectorAll('[data-presence-dot="true"]'),
    ).toHaveLength(0);

    const rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      `Aygul (${enMessages.chatYou})`,
      'Mehmet',
    ]);
  });

  it('fetches once on mount even as messages change and aborts an in-flight fetch on unmount', async () => {
    const ord1 = makeOrder('ord-1', '1001');
    const ord2 = makeOrder('ord-2', '1002');
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        data: {
          members: [{ id: 'admin-me', name: 'Aygul' }],
          orders: [ord1],
          products: [] as ChatProductRef[],
        },
      }),
    });

    const { rerender, unmount } = renderWithProviders(
      createElement(ChatGroupPanel),
      { locale: 'en' },
    );

    expect(await screen.findByText('Order #1001')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    mockUseChatContext.mockReturnValue({
      isConnected: true,
      onlineUserIds: new Set<string>(['admin-me']),
      messages: [
        makeMessage({ messageId: 'm-new', orderId: ord2.id, order: ord2 }),
      ],
    });
    rerender(createElement(ChatGroupPanel));

    expect(screen.getByText('Order #1002')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    unmount();

    // Verify unmount aborts an in-flight request
    const pending = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);
    const second = renderWithProviders(createElement(ChatGroupPanel), {
      locale: 'en',
    });
    const signal = fetchMock.mock.calls[1][1]?.signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    second.unmount();
    expect(signal.aborted).toBe(true);
  });

  it('puts live group mentions first, dedupes by id, ignores sending/error and other sessions, and caps at 5 each', async () => {
    const fetchedOrders = [
      makeOrder('ord-1', '1001'),
      makeOrder('ord-2', '1002'),
      makeOrder('ord-3', '1003'),
      makeOrder('ord-4', '1004'),
      makeOrder('ord-5', '1005'),
    ];
    const fetchedProducts = [
      makeProduct('prod-1', 'p-1', 'Phone 1'),
      makeProduct('prod-2', 'p-2', 'Phone 2'),
      makeProduct('prod-3', 'p-3', 'Phone 3'),
      makeProduct('prod-4', 'p-4', 'Phone 4'),
      makeProduct('prod-5', 'p-5', 'Phone 5'),
    ];

    const liveOrderNew = makeOrder('ord-live', '9001');
    const liveOrderExtra = makeOrder('ord-live-2', '9002');
    const liveProductNew = makeProduct('prod-live', 'p-live', 'Live Phone');
    const liveProductExtra = makeProduct(
      'prod-live-2',
      'p-live-2',
      'Live Phone 2',
    );
    const sendingOrder = makeOrder('ord-sending', '7777');
    const errorOrder = makeOrder('ord-error', '8888');
    const otherSessionOrder = makeOrder('ord-other', '6666');
    const sendingProduct = makeProduct('prod-sending', 'p-send', 'Sending');
    const errorProduct = makeProduct('prod-error', 'p-err', 'Error');
    const otherSessionProduct = makeProduct('prod-other', 'p-oth', 'Other');

    mockUseChatContext.mockReturnValue({
      isConnected: true,
      onlineUserIds: new Set<string>(),
      messages: [
        // Older live mention duplicates fetched ord-2 / prod-2 -> promoted
        makeMessage({
          messageId: 'm-1',
          orderId: fetchedOrders[1].id,
          order: fetchedOrders[1],
          productId: fetchedProducts[1].id,
          product: fetchedProducts[1],
        }),
        makeMessage({
          messageId: 'm-2',
          orderId: liveOrderNew.id,
          order: liveOrderNew,
          productId: liveProductNew.id,
          product: liveProductNew,
        }),
        // Newest live mention
        makeMessage({
          messageId: 'm-3',
          orderId: liveOrderExtra.id,
          order: liveOrderExtra,
          productId: liveProductExtra.id,
          product: liveProductExtra,
          status: undefined,
        }),
        // Ignored: sending, error, different session
        makeMessage({
          tempId: 't-sending',
          status: 'sending',
          orderId: sendingOrder.id,
          order: sendingOrder,
          productId: sendingProduct.id,
          product: sendingProduct,
        }),
        makeMessage({
          tempId: 't-error',
          status: 'error',
          orderId: errorOrder.id,
          order: errorOrder,
          productId: errorProduct.id,
          product: errorProduct,
        }),
        makeMessage({
          sessionId: 'sess-customer-1',
          messageId: 'm-other',
          orderId: otherSessionOrder.id,
          order: otherSessionOrder,
          productId: otherSessionProduct.id,
          product: otherSessionProduct,
        }),
      ],
    });

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        data: {
          members: [{ id: 'admin-me', name: 'Aygul' }],
          orders: fetchedOrders,
          products: fetchedProducts,
        },
      }),
    });

    renderWithProviders(createElement(ChatGroupPanel), { locale: 'en' });

    const orderTitles = await screen.findAllByText(/^Order #/);
    expect(orderTitles.map((el) => el.textContent)).toEqual([
      'Order #9002',
      'Order #9001',
      'Order #1002',
      'Order #1001',
      'Order #1003',
    ]);
    expect(screen.queryByText('Order #1004')).toBeNull();
    expect(screen.queryByText('Order #1005')).toBeNull();
    expect(screen.queryByText('Order #7777')).toBeNull();
    expect(screen.queryByText('Order #8888')).toBeNull();
    expect(screen.queryByText('Order #6666')).toBeNull();

    const productOpenLinks = screen
      .getAllByRole('link')
      .filter((el) => el.getAttribute('href')?.startsWith('/product/'));
    expect(productOpenLinks.map((el) => el.getAttribute('href'))).toEqual([
      '/product/p-live-2',
      '/product/p-live',
      '/product/p-2',
      '/product/p-1',
      '/product/p-3',
    ]);
    expect(screen.queryByText('Phone 4')).toBeNull();
    expect(screen.queryByText('Sending')).toBeNull();
    expect(screen.queryByText('Error')).toBeNull();
    expect(screen.queryByText('Other')).toBeNull();
  });

  it('wires attach callbacks and opens order/product links in new tabs', async () => {
    const user = userEvent.setup();
    const onAttachOrder = vi.fn();
    const onAttachProduct = vi.fn();
    const order = makeOrder('ord-42', '4242');
    const product = makeProduct('prod-7', 'pixel-9-pro', 'Pixel 9 Pro');

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        data: {
          members: [{ id: 'admin-me', name: 'Aygul' }],
          orders: [order],
          products: [product],
        },
      }),
    });

    renderWithProviders(
      createElement(ChatGroupPanel, { onAttachOrder, onAttachProduct }),
      { locale: 'en' },
    );

    const attachOrderBtn = await screen.findByRole('button', {
      name: `${enMessages.chatAttachOrder} #4242`,
    });
    await user.click(attachOrderBtn);
    expect(onAttachOrder).toHaveBeenCalledTimes(1);
    expect(onAttachOrder).toHaveBeenCalledWith(order);

    const attachProductBtn = screen.getByRole('button', {
      name: `${enMessages.chatAttachOrder} Pixel 9 Pro`,
    });
    await user.click(attachProductBtn);
    expect(onAttachProduct).toHaveBeenCalledTimes(1);
    expect(onAttachProduct).toHaveBeenCalledWith(product);

    const openOrderLink = screen.getByRole('link', {
      name: `${enMessages.chatOpenOrder} #4242`,
    });
    expect(openOrderLink).toHaveAttribute('href', '/admin/orders/ord-42');
    expect(openOrderLink).toHaveAttribute('target', '_blank');
    expect(openOrderLink).toHaveAttribute('rel', 'noopener noreferrer');

    const openProductLink = screen.getByRole('link', {
      name: `${enMessages.chatOpenOrder} Pixel 9 Pro`,
    });
    expect(openProductLink).toHaveAttribute('href', '/product/pixel-9-pro');
    expect(openProductLink).toHaveAttribute('target', '_blank');
    expect(openProductLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('shows empty state when no orders or products have been mentioned', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        data: {
          members: [{ id: 'admin-me', name: 'Aygul' }],
          orders: [] as ChatOrderRef[],
          products: [] as ChatProductRef[],
        },
      }),
    });

    renderWithProviders(createElement(ChatGroupPanel), { locale: 'en' });

    expect(
      await screen.findByText(enMessages.chatNothingMentioned),
    ).toBeInTheDocument();
  });

  it('shows error state on failure and retries when Try again is clicked', async () => {
    const user = userEvent.setup();
    fetchMock
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          data: {
            members: [{ id: 'admin-me', name: 'Aygul' }],
            orders: [] as ChatOrderRef[],
            products: [] as ChatProductRef[],
          },
        }),
      });

    renderWithProviders(createElement(ChatGroupPanel), { locale: 'en' });

    await waitFor(() => {
      expect(
        screen.getByText(enMessages.chatGroupLoadFailed),
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: enMessages.tryAgain }));

    await waitFor(() => {
      expect(
        screen.getByText(`Aygul (${enMessages.chatYou})`),
      ).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
