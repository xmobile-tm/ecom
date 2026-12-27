import handler from '@/pages/api/prices/sheet.page';
import type { NextApiRequest, NextApiResponse } from 'next';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, updatePrices } = vi.hoisted(() => ({
  db: { price: '10' },
  updatePrices: vi.fn(),
}));

// Columns that are empty on this row.
const empty = null as null;

const row = () => ({
  id: 'p1',
  name: 'Phone',
  price: db.price,
  priceInTmt: '200',
  displayPriceTmt: '200',
  salePriceTmt: empty,
  categoryId: empty,
  dollarRateId: empty,
  outOfStockAt: empty,
  productId: empty,
  product: empty,
});

vi.mock('@/lib/dbClient', () => ({
  default: { prices: { findMany: vi.fn(async () => [row()]) } },
}));
vi.mock('@/lib/priceWrites', () => ({ updatePrices }));
vi.mock('@/pages/api/utils/staffAuth', () => ({
  requireStaffBearerAuth: vi.fn(async () => ({ userId: 'u1' })),
}));
vi.mock('@/pages/api/utils/addCors', () => ({ default: vi.fn() }));

const save = async (price: string) => {
  let body: any;
  const res = {
    status: () => res,
    json: (value: unknown) => {
      body = value;
      return res;
    },
  } as unknown as NextApiResponse;
  const base = {
    name: 'Phone',
    price: '10',
    priceInTmt: '200',
    displayPriceTmt: '200',
    salePriceTmt: empty,
    categoryId: empty,
    dollarRateId: empty,
    isOutOfStock: false,
  };
  await handler(
    {
      method: 'POST',
      body: { edits: [{ id: 'p1', base, patch: { price } }] },
    } as NextApiRequest,
    res,
  );
  return body;
};

describe('POST /api/prices/sheet', () => {
  beforeEach(() => {
    db.price = '10';
    updatePrices.mockReset();
    updatePrices.mockImplementation(async (_userId, edits) => {
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
      db.price = edits[0].price;
      return { status: 200, body: { success: true } };
    });
  });

  it('reports a conflict to the second of two simultaneous saves', async () => {
    const [first, second] = await Promise.all([save('11'), save('12')]);

    expect(first.data.saved).toHaveLength(1);
    expect(second.data.conflicts).toHaveLength(1);
    expect(db.price).toBe('11');
  });

  it('keeps saving after a failed write, and hides the server error text', async () => {
    updatePrices.mockRejectedValueOnce(new Error('connection refused'));

    expect(await save('11')).toEqual({
      success: false,
      message: 'serverError',
    });
    expect((await save('11')).data.saved).toHaveLength(1);
  });
});
