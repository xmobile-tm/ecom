import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getChatsNeedingAttention,
  getHiddenProducts,
  getOrdersOverview,
  getPricesOverview,
  noImageInStockWhere,
  noPriceInStockWhere,
  previewOf,
  startOfShopDay,
} from '@/pages/api/admin/overview/services/overviewService';

const db = vi.hoisted(() => ({
  chatSession: { findMany: vi.fn() },
  userOrder: { groupBy: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  category: { findMany: vi.fn() },
  product: { count: vi.fn(), findMany: vi.fn() },
}));
const getStale = vi.hoisted(() => vi.fn());

vi.mock('@/lib/dbClient', () => ({ default: db }));
vi.mock('@/lib/priceStalenessQueries', () => ({
  getStaleProducts: getStale,
}));

const session = (
  id: string,
  role: string,
  at: string,
  content = 'hi',
  isRead = false,
  name = 'Ann',
) => ({
  id,
  users: [{ name }],
  messages: [{ senderRole: role, content, isRead, createdAt: new Date(at) }],
});

describe('overview service', () => {
  beforeEach(() => vi.clearAllMocks());

  it('chats: only customer-last, longest wait first, capped', async () => {
    db.chatSession.findMany.mockResolvedValue([
      session('new', 'FREE', '2026-01-02T10:00:00Z'),
      session('answered', 'ADMIN', '2026-01-01T10:00:00Z'),
      session('old', 'FREE', '2026-01-01T09:00:00Z', 'x'.repeat(200)),
      { id: 'empty', users: [], messages: [] },
      session('marked', 'FREE', '2026-01-01T08:00:00Z', 'hi', true),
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

  it('chats: a HELPER is a customer, not a staff reply', async () => {
    db.chatSession.findMany.mockResolvedValue([
      session('helper', 'HELPER', '2026-01-01T10:00:00Z'),
      session('super', 'SUPERUSER', '2026-01-01T10:00:00Z'),
    ]);
    const res = await getChatsNeedingAttention(5);
    expect(res.items.map((item) => item.sessionId)).toEqual(['helper']);
    // Whose chat it is: anyone who isn't staff.
    expect(db.chatSession.findMany.mock.calls[0][0].select.users.where).toEqual(
      { grade: { notIn: ['ADMIN', 'SUPERUSER'] } },
    );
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
    expect(res.oldest[0].createdAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('orders: takes the longest waiting unfinished ones, oldest first', async () => {
    db.userOrder.groupBy.mockResolvedValue([]);
    db.userOrder.findMany.mockResolvedValue([]);
    db.userOrder.count.mockResolvedValue(0);
    await getOrdersOverview(5);
    expect(db.userOrder.findMany.mock.calls[0][0]).toMatchObject({
      where: { status: { in: ['PENDING', 'IN_PROGRESS', 'ON_THE_WAY'] } },
      orderBy: { createdAt: 'asc' },
      take: 5,
    });
  });

  it('prices: counts tiers and groups stale products by subcategory', async () => {
    getStale.mockResolvedValue({
      a: { tier: 'red', days: 120 },
      b: { tier: 'orange', days: 40 },
      c: { tier: 'orange', days: 35 },
    });
    db.product.findMany.mockResolvedValue([
      { categoryId: 'c1' },
      { categoryId: 'c1' },
      { categoryId: 'c2' },
    ]);
    db.category.findMany.mockResolvedValue([
      { id: 'c2', name: 'Cables' },
      { id: 'c1', name: 'Phones' },
    ]);
    expect(await getPricesOverview()).toEqual({
      staleCount: 3,
      staleRed: 1,
      staleOrange: 2,
      staleBySubcategory: [
        { id: 'c1', name: 'Phones', count: 2 },
        { id: 'c2', name: 'Cables', count: 1 },
      ],
    });
  });

  it('prices: nothing stale makes no extra queries', async () => {
    getStale.mockResolvedValue({});
    expect(await getPricesOverview()).toEqual({
      staleCount: 0,
      staleRed: 0,
      staleOrange: 0,
      staleBySubcategory: [],
    });
    expect(db.product.findMany).not.toHaveBeenCalled();
    expect(db.category.findMany).not.toHaveBeenCalled();
  });

  it('hidden products: both reasons, soft-delete scope applied', async () => {
    db.product.count.mockResolvedValueOnce(4).mockResolvedValueOnce(7);
    db.product.findMany
      .mockResolvedValueOnce([
        {
          id: 'a',
          slug: 'a',
          name: 'A',
          imgUrls: [],
          cachedPrice: 0,
        },
      ])
      .mockResolvedValueOnce([]);
    const groups = await getHiddenProducts(5);
    expect(groups.map((g) => [g.reason, g.count])).toEqual([
      ['noImage', 4],
      ['noPrice', 7],
    ]);
    expect(groups[0].items[0]).toMatchObject({ imageUrl: null, price: null });
    // Out-of-stock products are their own group, never listed here.
    expect(noImageInStockWhere).toMatchObject({
      deletedAt: null,
      outOfStockAt: null,
    });
    expect(noPriceInStockWhere).toMatchObject({
      deletedAt: null,
      outOfStockAt: null,
    });
    expect(db.product.findMany.mock.calls[0][0].where).toBe(
      noImageInStockWhere,
    );
  });
});
