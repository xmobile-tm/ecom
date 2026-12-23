// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import ChatSupportPanel from '@/pages/components/chat/ChatSupportPanel';
import { SUPPORT_PHONES } from '@/pages/lib/constants';
import type { ChatOrderRef, ChatSession } from '@/pages/lib/types';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const mockUseUserContext = vi.hoisted(() => vi.fn());
vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => mockUseUserContext(),
}));

const makeOrder = (overrides: Partial<ChatOrderRef> = {}): ChatOrderRef => ({
  id: 'ord-1',
  orderNumber: '9001',
  status: 'IN_PROGRESS',
  totalPrice: '450',
  createdAt: '2026-12-20T10:00:00.000Z',
  productNames: [JSON.stringify({ en: 'Galaxy S25', tk: 'Galaxy S25' })],
  ...overrides,
});

const makeSession = (overrides: Partial<ChatSession> = {}): ChatSession => ({
  id: 'sess-cust-1',
  status: 'ACTIVE',
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
  ...overrides,
});

describe('ChatSupportPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'cust-1', grade: 'FREE', name: 'Customer' },
      accessToken: 'tok-cust',
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('renders orders with /orders/<id> new-tab links, attach callback, phones, and hours', async () => {
    const user = userEvent.setup();
    const onAttachOrder = vi.fn();
    const order = makeOrder({ id: 'ord-42', orderNumber: '9042' });

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, data: [order] }),
    });

    renderWithProviders(
      createElement(ChatSupportPanel, {
        session: makeSession(),
        onAttachOrder,
      }),
      { locale: 'en' },
    );

    expect(
      screen.getByRole('heading', { name: enMessages.myOrders }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: enMessages.supportPhoneLabel }),
    ).toBeInTheDocument();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/chat/orders?sessionId=sess-cust-1',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer tok-cust' },
      }),
    );

    await waitFor(() => {
      expect(screen.getByText('Order #9042')).toBeInTheDocument();
    });

    const openLink = screen.getByRole('link', {
      name: `${enMessages.chatOpenOrder} #9042`,
    });
    expect(openLink).toHaveAttribute('href', '/orders/ord-42');
    expect(openLink).toHaveAttribute('target', '_blank');
    expect(openLink).toHaveAttribute('rel', 'noopener noreferrer');

    const attachBtn = screen.getByRole('button', {
      name: `${enMessages.chatAttachOrder} #9042`,
    });
    await user.click(attachBtn);
    expect(onAttachOrder).toHaveBeenCalledTimes(1);
    expect(onAttachOrder).toHaveBeenCalledWith(order);

    SUPPORT_PHONES.forEach((phone) => {
      const label = enMessages[phone.labelKey];
      const telLink = screen.getByRole('link', {
        name: new RegExp(`${label}.*${phone.display.replace(/\+/g, '\\+')}`),
      });
      expect(telLink).toHaveAttribute('href', `tel:${phone.dial}`);
    });

    expect(
      screen.getByText(
        `${enMessages.supportHoursDays} ${enMessages.supportHoursTime}`,
      ),
    ).toBeInTheDocument();
  });

  it('hides the attach button on a closed session while keeping the /orders/<id> link', async () => {
    const order = makeOrder({ id: 'ord-closed', orderNumber: '9099' });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, data: [order] }),
    });

    renderWithProviders(
      createElement(ChatSupportPanel, {
        session: makeSession({ status: 'CLOSED' }),
        onAttachOrder: vi.fn(),
      }),
      { locale: 'en' },
    );

    await waitFor(() => {
      expect(screen.getByText('Order #9099')).toBeInTheDocument();
    });

    expect(
      screen.queryByRole('button', {
        name: new RegExp(enMessages.chatAttachOrder),
      }),
    ).toBeNull();

    const openLink = screen.getByRole('link', {
      name: `${enMessages.chatOpenOrder} #9099`,
    });
    expect(openLink).toHaveAttribute('href', '/orders/ord-closed');
    expect(openLink).toHaveAttribute('target', '_blank');
    expect(openLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('shows only support phones and hours and does not fetch when there is no session', () => {
    renderWithProviders(createElement(ChatSupportPanel, {}), { locale: 'en' });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('heading', { name: enMessages.myOrders }),
    ).toBeNull();
    expect(
      screen.getByRole('heading', { name: enMessages.supportPhoneLabel }),
    ).toBeInTheDocument();

    SUPPORT_PHONES.forEach((phone) => {
      const telLink = screen.getByRole('link', {
        name: new RegExp(phone.display.replace(/\+/g, '\\+')),
      });
      expect(telLink).toHaveAttribute('href', `tel:${phone.dial}`);
      expect(telLink).toHaveTextContent(enMessages[phone.labelKey]);
    });

    expect(
      screen.getByText(
        `${enMessages.supportHoursDays} ${enMessages.supportHoursTime}`,
      ),
    ).toBeInTheDocument();
  });
});
