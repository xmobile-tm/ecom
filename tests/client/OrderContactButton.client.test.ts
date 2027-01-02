// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import OrderContactButton from '@/pages/admin/orders/components/OrderContactButton';
import { takePendingChatOrder } from '@/pages/lib/pendingChatOrder';
import type { ChatOrderRef, ChatSession } from '@/pages/lib/types';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const mockPush = vi.hoisted(() => vi.fn());
const mockFetchWithCreds = vi.hoisted(() => vi.fn());

vi.mock('next/router', () => ({
  useRouter: () => ({
    push: mockPush,
    locale: 'en',
  }),
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({
    accessToken: 'tok-admin',
    setAccessToken: vi.fn(),
  }),
}));

vi.mock('@/pages/lib/fetch', () => ({
  useFetchWithCreds: () => mockFetchWithCreds,
}));

const sampleOrderRef: ChatOrderRef = {
  id: 'ord-1',
  orderNumber: '1042',
  status: 'PENDING',
  totalPrice: '320.00',
  createdAt: '2026-12-20T10:00:00.000Z',
  productNames: [JSON.stringify({ en: 'Pixel 9' })],
};

const sampleSession: ChatSession = {
  id: 'sess-42',
  status: 'ACTIVE',
  createdAt: '2026-12-22T10:00:00.000Z',
  updatedAt: '2026-12-22T10:00:00.000Z',
};

describe('OrderContactButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    takePendingChatOrder('sess-42');
  });

  it('posts orderId, disables while in flight, stores pending order, and navigates for orders with an account', async () => {
    const user = userEvent.setup();
    let resolvePost!: (value: unknown) => void;
    mockFetchWithCreds.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePost = resolve;
        }),
    );

    renderWithProviders(
      createElement(OrderContactButton, {
        order: {
          id: 'ord-1',
          userId: 'user-1',
          deliveryPhone: '+993 62 11-22-33',
          user: { name: 'Aman' },
        },
        onError: vi.fn(),
      }),
      { locale: 'en' },
    );

    const button = screen.getByRole('button', {
      name: enMessages.chatMessageCustomer,
    });
    expect(button).not.toBeDisabled();

    await user.click(button);
    expect(button).toBeDisabled();
    expect(mockFetchWithCreds).toHaveBeenCalledTimes(1);
    expect(mockFetchWithCreds).toHaveBeenCalledWith({
      accessToken: 'tok-admin',
      path: '/api/chat/session',
      method: 'POST',
      body: { orderId: 'ord-1' },
    });

    await act(async () => {
      resolvePost({
        success: true,
        data: { session: sampleSession, order: sampleOrderRef },
      });
    });

    expect(takePendingChatOrder('sess-42')).toEqual(sampleOrderRef);
    expect(mockPush).toHaveBeenCalledWith('/admin/chat?session=sess-42');
  });

  it('calls onError and does not navigate when the request fails', async () => {
    const user = userEvent.setup();
    const onError = vi.fn();
    mockFetchWithCreds.mockResolvedValueOnce({
      success: false,
      message: 'order has no account',
    });

    renderWithProviders(
      createElement(OrderContactButton, {
        order: {
          id: 'ord-1',
          userId: 'user-1',
          deliveryPhone: '+99362112233',
          user: { name: 'Aman' },
        },
        onError,
      }),
      { locale: 'en' },
    );

    const button = screen.getByRole('button', {
      name: enMessages.chatMessageCustomer,
    });
    await user.click(button);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
    expect(takePendingChatOrder('sess-42')).toBeNull();
    expect(button).not.toBeDisabled();
  });

  it('calls onError when fetch rejects', async () => {
    const user = userEvent.setup();
    const onError = vi.fn();
    mockFetchWithCreds.mockRejectedValueOnce(new Error('network'));

    renderWithProviders(
      createElement(OrderContactButton, {
        order: {
          id: 'ord-1',
          userId: 'user-1',
          deliveryPhone: '+99362112233',
          user: { name: 'Aman' },
        },
        onError,
      }),
      { locale: 'en' },
    );

    await user.click(
      screen.getByRole('button', { name: enMessages.chatMessageCustomer }),
    );
    expect(onError).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('renders a tel link with sanitized digits and leading plus when there is no account', () => {
    renderWithProviders(
      createElement(OrderContactButton, {
        order: {
          id: 'ord-guest',
          userId: null,
          deliveryPhone: ' +993 (62) 11-22+33 ',
          user: null,
        },
      }),
      { locale: 'en' },
    );

    const link = screen.getByRole('link', {
      name: enMessages.chatCallCustomer,
    });
    expect(link).toHaveAttribute('href', 'tel:+99362112233');
  });

  it('falls back to a tel link when userId is set but user is null (deleted account)', () => {
    renderWithProviders(
      createElement(OrderContactButton, {
        order: {
          id: 'ord-deleted-user',
          userId: 'user-gone',
          deliveryPhone: '862-11-22-33',
          user: null,
        },
      }),
      { locale: 'en' },
    );

    const link = screen.getByRole('link', {
      name: enMessages.chatCallCustomer,
    });
    expect(link).toHaveAttribute('href', 'tel:862112233');
  });

  it('renders nothing when there is no account and no usable phone number', () => {
    const { container, rerender } = renderWithProviders(
      createElement(OrderContactButton, {
        order: {
          id: 'ord-no-phone',
          userId: null,
          deliveryPhone: '   ',
          user: null,
        },
      }),
      { locale: 'en' },
    );

    expect(container.firstChild).toBeNull();

    rerender(
      createElement(OrderContactButton, {
        order: {
          id: 'ord-no-phone-2',
          userId: null,
          deliveryPhone: '+---',
          user: null,
        },
      }),
    );

    expect(container.firstChild).toBeNull();
  });
});
