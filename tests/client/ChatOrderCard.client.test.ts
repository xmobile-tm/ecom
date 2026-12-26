// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import ChatOrderCard from '@/pages/components/chat/ChatOrderCard';
import type { ChatOrderRef } from '@/pages/lib/types';
import { chatMeta } from '@/styles/theme';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';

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

describe('ChatOrderCard', () => {
  it('renders unavailable placeholder when order is null', () => {
    renderWithProviders(createElement(ChatOrderCard, { order: null }), {
      locale: 'en',
    });

    expect(
      screen.getByText(enMessages.chatOrderUnavailable),
    ).toBeInTheDocument();
  });

  it('renders order details without a customer name line when customerName is omitted', () => {
    renderWithProviders(
      createElement(ChatOrderCard, { order: makeOrder(), showDate: true }),
      { locale: 'en' },
    );

    expect(screen.getByText('Order #5501')).toBeInTheDocument();
    expect(screen.getByText(enMessages.inProgress)).toBeInTheDocument();
    expect(screen.getByText('Pixel 9')).toBeInTheDocument();
    expect(screen.getByText('+1')).toBeInTheDocument();
    expect(screen.getByText('320.50 TMT')).toBeInTheDocument();
    expect(screen.getByText('12/20/2026')).toBeInTheDocument();
  });

  it('renders customerName on its own single ellipsized 12px chatMeta line under the header row', () => {
    renderWithProviders(
      createElement(ChatOrderCard, {
        order: makeOrder({ customerName: 'Aman Berdiýew' }),
      }),
      { locale: 'en' },
    );

    const headerOrder = screen.getByText('Order #5501');
    const customerEl = screen.getByText('Aman Berdiýew');
    const productEl = screen.getByText('Pixel 9');

    expect(customerEl).toHaveStyle({
      color: chatMeta,
      fontSize: '12px',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    });

    // Customer name sits after header row and before product row
    expect(headerOrder.compareDocumentPosition(customerEl)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(customerEl.compareDocumentPosition(productEl)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('wraps the card in a link when href is provided', () => {
    renderWithProviders(
      createElement(ChatOrderCard, {
        order: makeOrder(),
        href: '/orders?orderId=ord-1',
      }),
      { locale: 'en' },
    );

    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', '/orders?orderId=ord-1');
  });
});
