import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getChatsNeedingAttention,
  getHiddenProducts,
  getOrdersOverview,
  getPricesOverview,
  noImageWhere,
  noPriceWhere,
  previewOf,
  startOfShopDay,
} from '@/pages/api/admin/overview/services/overviewService';

const db = vi.hoisted(() => ({
  chatSession: { findMany: vi.fn() },
  userOrder: { groupBy: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  dollarRate: { findFirst: vi.fn() },
  product: { count: vi.fn(), findMany: vi.fn() },
}));
const countStale = vi.hoisted(() => vi.fn());

vi.mock('@/lib/dbClient', () => ({ default: db }));
vi.mock('@/lib/priceStalenessQueries', () => ({
  countStaleProducts: countStale,
}));

const session = (
  id: string,
  role: string,
  at: string,
  content = 'hi',
  name = 'Ann',
) => ({
  id,
  users: [{ name }],
  messages: [{ senderRole: role, content, createdAt: new Date(at) }],
});

describe('overview service', () => {
  beforeEach(() => vi.clearAllMocks());

  it('chats: only customer-last, longest wait first, capped', async () => {
    db.chatSession.findMany.mockResolvedValue([
      session('new', 'FREE', '2026-01-02T10:00:00Z'),
      session('answered', 'ADMIN', '2026-01-01T10:00:00Z'),
      session('old', 'FREE', '2026-01-01T09:00:00Z', 'x'.repeat(200)),
      { id: 'empty', users: [], messages: [] },
    ]);
    const res = await getChatsNeedingAttention(1);
    expect(res.total).toBe(2);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].sessionId).toBe('old');
    expect(res.items[0].preview.length).toBeLessThanOrEqual(80);
    expect(db.chatSession.findMany.mock.calls[0][0].where).toEqual({
      status: { in: ['PENDING', 'ACTIVE'] },
    });
  });

  it('previewOf collapses whitespace', () => {
    expect(previewOf('a \n  b')).toBe('a b');
  });

  it('startOfShopDay is local midnight of Ashgabat (UTC+5)', () => {
    expect(startOfShopDay(new Date('2026-03-10T21:00:00Z')).toISOString()).toBe(
      '2026-03-10T19:00:00.000Z',
    );
    expect(startOfShopDay(new Date('2026-03-10T10:00:00Z')).toISOString()).toBe(
      '2026-03-09T19:00:00.000Z',
    );
  });

  it('orders: zero-fills missing statuses', async () => {
    db.userOrder.groupBy.mockResolvedValue([
      { status: 'PENDING', _count: { _all: 3 } },
    ]);
    db.userOrder.findMany.mockResolvedValue([
      {
        id: 'o1',
        orderNumber: 'N1',
        status: 'PENDING',
        totalPrice: '10',
        userName: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    db.userOrder.count.mockResolvedValue(2);
    const res = await getOrdersOverview(5);
    expect(res.countsByStatus).toEqual({
      PENDING: 3,
      IN_PROGRESS: 0,
      ON_THE_WAY: 0,
    });
    expect(res.today).toBe(2);
    expect(res.latest[0].createdAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('prices: sums tiers and handles a missing rate', async () => {
    countStale.mockResolvedValue({ orange: 2, red: 1 });
    db.dollarRate.findFirst.mockResolvedValue(null);
    expect(await getPricesOverview()).toMatchObject({
      staleCount: 3,
      staleRed: 1,
      staleOrange: 2,
      dollarRate: null,
    });
    db.dollarRate.findFirst.mockResolvedValue({
      rate: 19.5,
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    });
    expect((await getPricesOverview()).dollarRate).toEqual({
      rate: 19.5,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('hidden products: both reasons, soft-delete scope applied', async () => {
    db.product.count.mockResolvedValueOnce(4).mockResolvedValueOnce(7);
    db.product.findMany
      .mockResolvedValueOnce([{ id: 'a', slug: 'a', name: 'A' }])
      .mockResolvedValueOnce([]);
    const groups = await getHiddenProducts(5);
    expect(groups.map((g) => [g.reason, g.count])).toEqual([
      ['noImage', 4],
      ['noPrice', 7],
    ]);
    expect(noImageWhere).toMatchObject({ deletedAt: null });
    expect(noPriceWhere).toMatchObject({ deletedAt: null });
  });
});
