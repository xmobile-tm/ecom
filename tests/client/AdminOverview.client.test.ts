// @vitest-environment jsdom

import type { AdminOverview } from '@/lib/adminOverviewTypes';
import OverviewBlocks, {
  waitingParts,
} from '@/pages/admin/overview/OverviewBlocks';
import { screen, within } from '@testing-library/react';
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
  prices: {
    staleCount: 0,
    staleRed: 0,
    staleOrange: 0,
    staleBySubcategory: [],
  },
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
    expect(screen.queryByTestId('overview-stale-warning')).toBeNull();
    expect(screen.queryByTestId('overview-chats-alert')).toBeNull();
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
          items: [
            {
              id: 'p1',
              slug: 'phone',
              name: 'Phone',
              imageUrl: null,
              price: 5,
            },
          ],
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

  it('flags waiting chats and lists stale prices per subcategory', () => {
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
      prices: {
        staleCount: 5,
        staleRed: 2,
        staleOrange: 3,
        staleBySubcategory: [
          { id: 'c1', name: 'Phones', count: 4 },
          { id: 'c2', name: 'Cables', count: 1 },
        ],
      },
    });
    expect(screen.getByTestId('overview-chats-alert')).toBeTruthy();
    expect(screen.getByTestId('overview-stale-warning')).toBeTruthy();
    const list = within(screen.getByTestId('overview-stale-list'));
    expect(list.getByText('Phones')).toBeTruthy();
    expect(list.getByText('4')).toBeTruthy();
    expect(list.getByText('Cables')).toBeTruthy();
  });

  it('shows order rows with a status pill and no dollar rate', () => {
    render({
      ...base,
      orders: {
        ...base.orders,
        countsByStatus: { PENDING: 1, IN_PROGRESS: 0, ON_THE_WAY: 0 },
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
    });
    const row = within(screen.getByTestId('overview-order-row'));
    expect(row.getByText('#7')).toBeTruthy();
    expect(row.getByText('Aman')).toBeTruthy();
    expect(row.getByText('100 TMT')).toBeTruthy();
    expect(row.getByText('Pending')).toBeTruthy();
    expect(screen.queryByTestId('overview-rate')).toBeNull();
  });

  it('shows mini cards, with an icon where a product has no image', () => {
    render({
      ...base,
      hiddenProducts: [
        {
          reason: 'noImage',
          count: 1,
          items: [
            {
              id: 'p1',
              slug: 'phone',
              name: 'Phone',
              imageUrl: null,
              price: 5,
            },
          ],
        },
        {
          reason: 'noPrice',
          count: 1,
          items: [
            {
              id: 'p2',
              slug: 'cable',
              name: 'Cable',
              imageUrl: '/media/x.jpg',
              price: null,
            },
          ],
        },
      ],
    });
    expect(screen.getAllByTestId('overview-mini-card')).toHaveLength(2);
    expect(screen.getAllByTestId('overview-mini-card-noimage')).toHaveLength(1);
    expect(document.querySelector('img[src="/media/x.jpg"]')).toBeTruthy();
  });

  it('shows localized names stored as JSON', () => {
    render({
      ...base,
      prices: {
        ...base.prices,
        staleCount: 1,
        staleBySubcategory: [
          { id: 'c1', name: '{"tk":"Telefonlar","en":"Phones"}', count: 1 },
        ],
      },
      hiddenProducts: [
        {
          reason: 'noImage',
          count: 1,
          items: [
            {
              id: 'p1',
              slug: 'watch',
              name: '{"en":"Galaxy Watch"}',
              imageUrl: null,
              price: null,
            },
          ],
        },
        { reason: 'noPrice', count: 0, items: [] },
      ],
    });
    expect(screen.getByText('Telefonlar')).toBeTruthy();
    expect(screen.getByText('Galaxy Watch')).toBeTruthy();
  });
});
