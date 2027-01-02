// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import type { ChatOrderRef, ChatSession } from '@/pages/lib/types';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockUseUserContext = vi.fn();
vi.mock('@/pages/components/chat/CustomerNotes', () => ({
  default: (): null => null,
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => mockUseUserContext(),
}));

// eslint-disable-next-line import/first
import ChatCustomerPanel from '@/pages/components/chat/ChatCustomerPanel';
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

const makeSession = (overrides: Partial<ChatSession> = {}): ChatSession => ({
  id: 'sess-1',
  status: 'ACTIVE',
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
  users: [
    {
      id: 'admin-1',
      name: 'Admin User',
      email: 'admin@xmobile.tm',
      grade: 'ADMIN',
      phoneNumber: '+99365000000',
    } as NonNullable<ChatSession['users']>[number],
    {
      id: 'cust-1',
      name: 'Aygul Berdiyeva',
      email: 'aygul@example.com',
      grade: 'FREE',
      phoneNumber: '+99361234567',
    } as NonNullable<ChatSession['users']>[number],
  ],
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

describe('ChatCustomerPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN', name: 'Admin' },
      accessToken: 'tok-admin',
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('renders customer contact details, orders in API order, attach callback, and open link in a new tab', async () => {
    const user = userEvent.setup();
    const onAttachOrder = vi.fn();
    const onClose = vi.fn();
    const newerOrder = makeOrder({
      id: 'ord-2',
      orderNumber: '5502',
      createdAt: '2026-12-22T10:00:00.000Z',
    });
    const olderOrder = makeOrder({
      id: 'ord-1',
      orderNumber: '5501',
      createdAt: '2026-12-19T10:00:00.000Z',
    });

    const deferred = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(deferred.promise);

    renderWithProviders(
      createElement(ChatCustomerPanel, {
        session: makeSession(),
        onAttachOrder,
        onClose,
      }),
      { locale: 'en' },
    );

    expect(screen.getByText('Aygul Berdiyeva')).toBeInTheDocument();
    expect(screen.queryByText('Admin User')).not.toBeInTheDocument();

    const emailLink = screen.getByRole('link', { name: 'aygul@example.com' });
    expect(emailLink).toHaveAttribute('href', 'mailto:aygul@example.com');

    const phoneLink = screen.getByRole('link', { name: '+99361234567' });
    expect(phoneLink).toHaveAttribute('href', 'tel:+99361234567');

    expect(
      screen.getByRole('heading', { name: enMessages.chatOrdersTab }),
    ).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/chat/orders?sessionId=sess-1',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer tok-admin' },
      }),
    );

    await act(async () => {
      deferred.resolve({
        ok: true,
        json: async () => ({ success: true, data: [newerOrder, olderOrder] }),
      } as Response);
    });

    const orderTitles = await screen.findAllByText(/^Order #/);
    expect(orderTitles.map((el) => el.textContent)).toEqual([
      'Order #5502',
      'Order #5501',
    ]);

    const attachBtn = screen.getByRole('button', {
      name: `${enMessages.chatAttachOrder} #5502`,
    });
    await user.click(attachBtn);
    expect(onAttachOrder).toHaveBeenCalledTimes(1);
    expect(onAttachOrder).toHaveBeenCalledWith(newerOrder);

    const openLink = screen.getByRole('link', {
      name: `${enMessages.chatOpenOrder} #5502`,
    });
    expect(openLink).toHaveAttribute('href', '/admin/orders/ord-2');
    expect(openLink).toHaveAttribute('target', '_blank');
    expect(openLink).toHaveAttribute('rel', 'noopener noreferrer');

    await user.click(screen.getByRole('button', { name: enMessages.close }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('omits phone link when missing and falls back to Guest when customer name is blank', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, data: [] as ChatOrderRef[] }),
    });

    const session = makeSession({
      users: [
        {
          id: 'cust-2',
          name: '   ',
          email: 'nophone@example.com',
          grade: 'FREE',
          phoneNumber: null,
        } as NonNullable<ChatSession['users']>[number],
      ],
    });

    renderWithProviders(createElement(ChatCustomerPanel, { session }), {
      locale: 'en',
    });

    expect(screen.getByText(enMessages.chatGuest)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'nophone@example.com' }),
    ).toHaveAttribute('href', 'mailto:nophone@example.com');
    expect(screen.queryByRole('link', { name: /\+993/ })).toBeNull();
    expect(screen.queryByRole('button', { name: enMessages.close })).toBeNull();

    await waitFor(() => {
      expect(screen.getByText(enMessages.noOrdersFound)).toBeInTheDocument();
    });
  });

  it('hides the attach button on a closed session while keeping the open link', async () => {
    const order = makeOrder({ id: 'ord-closed', orderNumber: '6001' });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, data: [order] }),
    });

    renderWithProviders(
      createElement(ChatCustomerPanel, {
        session: makeSession({ status: 'CLOSED' }),
        onAttachOrder: vi.fn(),
      }),
      { locale: 'en' },
    );

    await waitFor(() => {
      expect(screen.getByText('Order #6001')).toBeInTheDocument();
    });

    expect(
      screen.queryByRole('button', {
        name: new RegExp(enMessages.chatAttachOrder),
      }),
    ).toBeNull();

    const openLink = screen.getByRole('link', {
      name: `${enMessages.chatOpenOrder} #6001`,
    });
    expect(openLink).toHaveAttribute('href', '/admin/orders/ord-closed');
    expect(openLink).toHaveAttribute('target', '_blank');
  });

  it('shows error state and retries fetching when Try again is clicked', async () => {
    const user = userEvent.setup();
    const order = makeOrder({ id: 'ord-retry', orderNumber: '7001' });

    fetchMock
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [order] }),
      });

    renderWithProviders(
      createElement(ChatCustomerPanel, {
        session: makeSession(),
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
      expect(screen.getByText('Order #7001')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('drops previous orders immediately on session switch, aborts old fetch, and ignores late old responses', async () => {
    const firstOrder = makeOrder({ id: 'ord-a1', orderNumber: '1001' });
    const lateOrder = makeOrder({ id: 'ord-b-late', orderNumber: '2002' });
    const newOrder = makeOrder({ id: 'ord-c', orderNumber: '3003' });

    const deferredB = createDeferred<Response>();
    const deferredC = createDeferred<Response>();

    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [firstOrder] }),
      })
      .mockReturnValueOnce(deferredB.promise)
      .mockReturnValueOnce(deferredC.promise);

    const sessionA = makeSession({ id: 'sess-A' });
    const sessionB = makeSession({ id: 'sess-B' });
    const sessionC = makeSession({ id: 'sess-C' });

    const { rerender } = renderWithProviders(
      createElement(ChatCustomerPanel, { session: sessionA }),
      { locale: 'en' },
    );

    await waitFor(() => {
      expect(screen.getByText('Order #1001')).toBeInTheDocument();
    });

    // Switch A -> B: old order disappears synchronously right after rerender
    rerender(createElement(ChatCustomerPanel, { session: sessionB }));
    expect(screen.queryByText('Order #1001')).toBeNull();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();

    const signalB = fetchMock.mock.calls[1][1]?.signal as AbortSignal;
    expect(signalB.aborted).toBe(false);

    // Switch B -> C while B is still pending
    rerender(createElement(ChatCustomerPanel, { session: sessionC }));
    expect(signalB.aborted).toBe(true);

    // Resolve C first, then let B arrive late
    await act(async () => {
      deferredC.resolve({
        ok: true,
        json: async () => ({ success: true, data: [newOrder] }),
      } as Response);
    });
    await waitFor(() => {
      expect(screen.getByText('Order #3003')).toBeInTheDocument();
    });

    await act(async () => {
      deferredB.resolve({
        ok: true,
        json: async () => ({ success: true, data: [lateOrder] }),
      } as Response);
    });

    expect(screen.getByText('Order #3003')).toBeInTheDocument();
    expect(screen.queryByText('Order #2002')).toBeNull();
  });

  it('does not refetch when the session object changes identity with the same id', async () => {
    const order = makeOrder({ id: 'ord-stay', orderNumber: '8008' });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, data: [order] }),
    });

    const initialSession = makeSession({ id: 'sess-same' });
    const { rerender } = renderWithProviders(
      createElement(ChatCustomerPanel, { session: initialSession }),
      { locale: 'en' },
    );

    await waitFor(() => {
      expect(screen.getByText('Order #8008')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const updatedSession = {
      ...initialSession,
      updatedAt: '2026-12-23T12:00:00.000Z',
      messages: [{ content: 'New message' }],
    };
    rerender(createElement(ChatCustomerPanel, { session: updatedSession }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Order #8008')).toBeInTheDocument();
  });
});
