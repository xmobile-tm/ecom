// @vitest-environment jsdom

import type { AdminOverview } from '@/lib/adminOverviewTypes';
import OverviewBlocks, {
  waitingParts,
} from '@/pages/admin/overview/OverviewBlocks';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));

const fetchMock = vi.fn();
const stats = (widgets: unknown[]) => ({
  success: true,
  data: {
    from: '',
    to: '',
    granularity: 'day',
    widgets,
    userCount: 42,
    telekomBalance: 12.5,
  },
});

const NOW = Date.parse('2026-12-21T12:00:00Z');

const base: AdminOverview = {
  chats: { total: 0, items: [] },
  orders: {
    countsByStatus: { PENDING: 0, IN_PROGRESS: 0, ON_THE_WAY: 0 },
    oldest: [],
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

const onEditProduct = vi.fn();
const render = (data: AdminOverview) =>
  renderWithProviders(
    createElement(OverviewBlocks, { data, now: NOW, onEditProduct }),
  );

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
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'me', grade: 'SUPERUSER' } as never,
      setUser: vi.fn(),
      accessToken: 'token',
      setAccessToken: vi.fn(),
      isLoading: false,
    });
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
    fetchMock.mockResolvedValue({ success: false });
  });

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
        oldest: [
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
    expect(hrefs).not.toContain('/product/phone');
    fireEvent.click(screen.getByTestId('overview-mini-card'));
    expect(onEditProduct).toHaveBeenCalledWith('p1');
    expect(screen.getByText('Products with stale prices: 3')).toBeTruthy();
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

  it('shows a big green tick when no price is stale', () => {
    render(base);
    const stale = within(screen.getByTestId('overview-stale'));
    expect(stale.getByTestId('overview-stale-done')).toBeTruthy();
    expect(stale.getByText('All prices are up to date')).toBeTruthy();
    expect(screen.queryByTestId('overview-stale-cheer')).toBeNull();
  });

  it('keeps the cheer for leftover room while prices are stale', () => {
    render({ ...base, prices: { ...base.prices, staleCount: 1 } });
    expect(screen.queryByTestId('overview-stale-done')).toBeNull();
    const cheer = screen.getByTestId('overview-stale-cheer');
    expect(cheer.textContent).toBe(
      'A little more effort and it will be clean here!',
    );
    // jsdom has no layout: check that it is hidden until there is room.
    const css = [...document.querySelectorAll('style')]
      .map((node) => node.textContent)
      .join('');
    expect(css).toContain('@container (min-height: 120px)');
    expect(window.getComputedStyle(cheer).display).toBe('none');
  });

  it('shows order rows with a status pill and no dollar rate', () => {
    render({
      ...base,
      orders: {
        ...base.orders,
        countsByStatus: { PENDING: 1, IN_PROGRESS: 0, ON_THE_WAY: 0 },
        oldest: [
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
    expect(row.queryByText('#7')).toBeNull();
    expect(row.getByText('Aman')).toBeTruthy();
    // Created-at sits in the third column, after customer and amount.
    expect(row.getByTestId('overview-order-created').textContent).toMatch(
      /^21\.12\.2026 \d\d:\d\d$/,
    );
    const cells = [...(row.getByText('Aman').parentElement?.children ?? [])];
    expect(cells.map((c) => c.textContent?.slice(0, 3))).toEqual([
      'Ama',
      '100',
      '21.',
      'Pen',
    ]);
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

  it('links "View all" to the hidden products page', () => {
    render(base);
    expect(screen.queryByTestId('overview-hidden-view-all')).toBeNull();
    render({
      ...base,
      hiddenProducts: [
        {
          reason: 'noImage',
          count: 20,
          items: Array.from({ length: 8 }, (_, i) => ({
            id: `p${i}`,
            slug: `s${i}`,
            name: `P${i}`,
            imageUrl: null,
            price: 1,
          })),
        },
        { reason: 'noPrice', count: 0, items: [] },
      ],
    });
    expect(
      screen.getByTestId('overview-hidden-view-all').getAttribute('href'),
    ).toBe('/admin/products/hidden');
    expect(screen.getAllByTestId('overview-mini-card')).toHaveLength(8);
  });

  it('fills the stat tiles from analytics (superuser)', async () => {
    fetchMock.mockImplementation(async ({ path }: { path: string }) =>
      path.includes('kpi_revenue')
        ? stats([
            {
              id: 'kpi_revenue',
              kind: 'kpi',
              unit: 'tmt',
              data: { kind: 'kpi', value: 500, previous: null },
            },
          ])
        : stats([
            {
              id: 'kpi_visitors',
              kind: 'kpi',
              unit: 'count',
              data: { kind: 'kpi', value: 17, previous: null },
            },
            {
              id: 'top_products',
              kind: 'topN',
              unit: 'count',
              data: {
                kind: 'topN',
                rows: [
                  {
                    key: 'p1',
                    label: 'Galaxy',
                    value: 9,
                    href: '/product/galaxy',
                  },
                ],
              },
            },
          ]),
    );
    render(base);
    await waitFor(() =>
      expect(
        within(screen.getByTestId('overview-stat-top')).getByText('Galaxy'),
      ).toBeTruthy(),
    );
    expect(
      within(screen.getByTestId('overview-stat-telekom')).getByText(/12/),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('overview-stat-visitors')).getByText('17'),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('overview-stat-revenue')).getByText(/500/),
    ).toBeTruthy();
    const paths = fetchMock.mock.calls.map((c) => c[0].path as string);
    expect(
      paths.some((p) => p.includes('widgets=kpi_visitors%2Ctop_products')),
    ).toBe(true);
  });

  it('shows the user count instead of revenue for a plain admin', async () => {
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'me', grade: 'ADMIN' } as never,
      setUser: vi.fn(),
      accessToken: 'token',
      setAccessToken: vi.fn(),
      isLoading: false,
    });
    fetchMock.mockResolvedValue(stats([]));
    render(base);
    await waitFor(() =>
      expect(
        within(screen.getByTestId('overview-stat-users')).getByText('42'),
      ).toBeTruthy(),
    );
    expect(screen.queryByTestId('overview-stat-revenue')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
