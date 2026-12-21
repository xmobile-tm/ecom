// @vitest-environment jsdom

import type { AdminOverview } from '@/lib/adminOverviewTypes';
import OverviewBlocks, {
  waitingParts,
} from '@/pages/admin/overview/OverviewBlocks';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const NOW = Date.parse('2026-12-21T12:00:00Z');

const base: AdminOverview = {
  chats: { total: 0, items: [] },
  orders: {
    countsByStatus: { PENDING: 0, IN_PROGRESS: 0, ON_THE_WAY: 0 },
    latest: [],
    today: 0,
  },
  prices: { staleCount: 0, staleRed: 0, staleOrange: 0, dollarRate: null },
  hiddenProducts: [
    { reason: 'noImage', count: 0, items: [] },
    { reason: 'noPrice', count: 0, items: [] },
  ],
};

const render = (data: AdminOverview) =>
  renderWithProviders(createElement(OverviewBlocks, { data, now: NOW }));

describe('waitingParts', () => {
  it('picks minutes, hours, days', () => {
    expect(waitingParts('2026-12-21T11:30:00Z', NOW)).toEqual({
      key: 'adminOverviewWaitMin',
      count: 30,
    });
    expect(waitingParts('2026-12-21T07:00:00Z', NOW).count).toBe(5);
    expect(waitingParts('2026-12-17T12:00:00Z', NOW)).toEqual({
      key: 'adminOverviewWaitDay',
      count: 4,
    });
  });
});

describe('OverviewBlocks', () => {
  it('shows empty states and drops the hidden-products card', () => {
    render(base);
    expect(screen.getByText('All chats answered')).toBeTruthy();
    expect(screen.getByText('All prices are up to date')).toBeTruthy();
    expect(screen.queryByTestId('overview-hidden')).toBeNull();
  });

  it('links chat, order and product rows', () => {
    render({
      ...base,
      chats: {
        total: 1,
        items: [
          {
            sessionId: 's1',
            customerName: 'Aman',
            preview: 'hello',
            waitingSince: '2026-12-21T11:00:00Z',
          },
        ],
      },
      orders: {
        ...base.orders,
        latest: [
          {
            id: 'o1',
            orderNumber: '7',
            status: 'PENDING',
            totalPrice: '100',
            customerName: 'Aman',
            createdAt: '2026-12-21T11:00:00Z',
          },
        ],
      },
      prices: { ...base.prices, staleCount: 3 },
      hiddenProducts: [
        {
          reason: 'noImage',
          count: 1,
          items: [{ id: 'p1', slug: 'phone', name: 'Phone' }],
        },
        { reason: 'noPrice', count: 0, items: [] },
      ],
    });
    const hrefs = screen
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/admin/chat?session=s1');
    expect(hrefs).toContain('/admin/orders/o1');
    expect(hrefs).toContain('/product/phone');
    expect(screen.getByText('3 stale prices')).toBeTruthy();
  });
});
