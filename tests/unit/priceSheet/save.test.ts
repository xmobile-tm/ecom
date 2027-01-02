import type { Prices } from '@prisma/client';
import { createMocks } from 'node-mocks-http';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  baseOf,
  hasConflict,
  isApplied,
  SHEET_SAVE_CHUNK,
  type PriceBase,
} from '@/lib/priceSheetSave';
import handler from '@/pages/api/prices/sheet.page';

const {
  findManyMock,
  findRatesMock,
  findCategoriesMock,
  updatePricesMock,
  resyncWrittenPricesMock,
  requireStaffMock,
} = vi.hoisted(() => ({
  findManyMock: vi.fn(),
  findRatesMock: vi.fn(),
  findCategoriesMock: vi.fn(),
  updatePricesMock: vi.fn(),
  resyncWrittenPricesMock: vi.fn(),
  requireStaffMock: vi.fn(),
}));

vi.mock('@/lib/dbClient', () => ({
  default: {
    prices: { findMany: findManyMock },
    dollarRate: { findMany: findRatesMock },
    category: { findMany: findCategoriesMock },
  },
}));

vi.mock('@/lib/priceWrites', () => ({
  updatePrices: updatePricesMock,
  resyncWrittenPrices: resyncWrittenPricesMock,
}));

vi.mock('@/pages/api/utils/staffAuth', () => ({
  requireStaffBearerAuth: requireStaffMock,
}));

type PriceRow = Prices & { product?: { id: string; name: string } | null };

function makeRow(overrides: Partial<PriceRow> = {}): PriceRow {
  return {
    id: 'p-1',
    name: 'iPhone 16 128GB',
    price: '100',
    priceInTmt: '2000',
    displayPriceTmt: '2000',
    salePriceTmt: null,
    categoryId: 'cat-1',
    productId: 'prod-1',
    dollarRateId: 1,
    outOfStockAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    priceCheckedAt: new Date('2026-01-01T00:00:00Z'),
    product: { id: 'prod-1', name: '{"en":"iPhone 16"}' },
    ...overrides,
  };
}

function makeBase(overrides: Partial<PriceBase> = {}): PriceBase {
  return {
    name: 'iPhone 16 128GB',
    price: '100',
    priceInTmt: '2000',
    displayPriceTmt: '2000',
    salePriceTmt: null,
    categoryId: 'cat-1',
    dollarRateId: 1,
    isOutOfStock: false,
    ...overrides,
  };
}

async function invoke(method: string, body?: unknown) {
  const { req, res } = createMocks({
    method: method as any,
    url: '/api/prices/sheet',
    body: body as Record<string, unknown>,
  });
  await handler(req as any, res as any);
  return {
    status: res._getStatusCode(),
    body: res._getJSONData(),
    headers: res._getHeaders(),
    res,
  };
}

describe('priceSheetSave pure helpers', () => {
  it('exports SHEET_SAVE_CHUNK as 25', () => {
    expect(SHEET_SAVE_CHUNK).toBe(25);
  });

  describe('baseOf', () => {
    it('extracts base fields and maps outOfStockAt to boolean', () => {
      const inStock = makeRow({ outOfStockAt: null });
      expect(baseOf(inStock)).toEqual(makeBase({ isOutOfStock: false }));

      const outOfStock = makeRow({
        outOfStockAt: new Date('2026-02-01T00:00:00Z'),
        displayPriceTmt: null,
        salePriceTmt: '1800',
        categoryId: null,
        dollarRateId: null,
      });
      expect(baseOf(outOfStock)).toEqual({
        name: 'iPhone 16 128GB',
        price: '100',
        priceInTmt: '2000',
        displayPriceTmt: null,
        salePriceTmt: '1800',
        categoryId: null,
        dollarRateId: null,
        isOutOfStock: true,
      });
    });

    it('treats a serialized date string for outOfStockAt as out of stock', () => {
      const row = {
        ...makeRow(),
        outOfStockAt: '2026-02-01T00:00:00.000Z',
      };
      expect(baseOf(row).isOutOfStock).toBe(true);
    });
  });

  describe('hasConflict', () => {
    it('returns false when patch is empty even if row changed', () => {
      const base = makeBase();
      const current = makeBase({ name: 'Changed', price: '999' });
      expect(hasConflict(base, current, {})).toBe(false);
    });

    it('conflicts across any money group field when any money field is patched', () => {
      const base = makeBase();
      const moneyChanges: PriceBase[] = [
        makeBase({ price: '105' }),
        makeBase({ priceInTmt: '2100' }),
        makeBase({ displayPriceTmt: '2050' }),
        makeBase({ dollarRateId: 2 }),
      ];
      const moneyPatches = [
        { price: '110' },
        { priceInTmt: '2200' },
        { displayPriceTmt: '2200' },
        { dollarRateId: 3 },
      ];

      for (const current of moneyChanges) {
        for (const patch of moneyPatches) {
          expect(hasConflict(base, current, patch)).toBe(true);
        }
      }
    });

    it('compares money strings numerically when both are finite', () => {
      const base = makeBase({
        price: '100',
        priceInTmt: '2000.0',
        displayPriceTmt: '2000',
      });
      const current = makeBase({
        price: '100.00',
        priceInTmt: ' 2000 ',
        displayPriceTmt: '2000.00',
      });
      expect(hasConflict(base, current, { price: '110' })).toBe(false);
    });

    it('compares non-finite money text trimmed and keeps empty distinct from 0', () => {
      const legacyBase = makeBase({ price: 'NaN' });
      expect(
        hasConflict(legacyBase, makeBase({ price: ' NaN ' }), { price: '50' }),
      ).toBe(false);
      expect(
        hasConflict(legacyBase, makeBase({ price: '55' }), { price: '50' }),
      ).toBe(true);
      expect(
        hasConflict(makeBase({ price: '' }), makeBase({ price: '0' }), {
          price: '50',
        }),
      ).toBe(true);
    });

    it('uses regularPriceOf semantics for shown price in the money group', () => {
      const base = makeBase({ priceInTmt: '2000', displayPriceTmt: null });
      const sameShown = makeBase({
        priceInTmt: '2000',
        displayPriceTmt: '2000',
      });
      const zeroDisplay = makeBase({
        priceInTmt: '2000',
        displayPriceTmt: '0',
      });
      const pinnedDifferent = makeBase({
        priceInTmt: '2000',
        displayPriceTmt: '2100',
      });

      expect(hasConflict(base, sameShown, { price: '110' })).toBe(false);
      expect(hasConflict(base, zeroDisplay, { price: '110' })).toBe(false);
      expect(hasConflict(base, pinnedDifferent, { price: '110' })).toBe(true);
    });

    it('ignores changes outside the touched group', () => {
      const base = makeBase();
      const nonMoneyChanged = makeBase({
        name: 'Renamed',
        salePriceTmt: '1500',
        categoryId: 'cat-2',
        isOutOfStock: true,
      });
      expect(hasConflict(base, nonMoneyChanged, { price: '110' })).toBe(false);

      const moneyChanged = makeBase({
        price: '120',
        priceInTmt: '2400',
        displayPriceTmt: '2400',
        dollarRateId: 2,
      });
      expect(hasConflict(base, moneyChanged, { name: 'New Name' })).toBe(false);
      expect(hasConflict(base, moneyChanged, { salePriceTmt: '1800' })).toBe(
        false,
      );
      expect(hasConflict(base, moneyChanged, { categoryId: 'cat-9' })).toBe(
        false,
      );
      expect(hasConflict(base, moneyChanged, { isOutOfStock: true })).toBe(
        false,
      );
    });

    it('treats sale, category, stock and name as separate conflict groups', () => {
      const base = makeBase({ salePriceTmt: '1800' });

      expect(
        hasConflict(base, makeBase({ salePriceTmt: '1800.00' }), {
          salePriceTmt: '1700',
        }),
      ).toBe(false);
      expect(
        hasConflict(base, makeBase({ salePriceTmt: '1750' }), {
          salePriceTmt: '1700',
        }),
      ).toBe(true);
      expect(
        hasConflict(base, makeBase({ salePriceTmt: null }), {
          salePriceTmt: '1700',
        }),
      ).toBe(true);
      expect(
        hasConflict(
          makeBase({ salePriceTmt: null }),
          makeBase({ salePriceTmt: '1750' }),
          { salePriceTmt: null },
        ),
      ).toBe(true);

      expect(
        hasConflict(base, makeBase({ categoryId: 'cat-2' }), {
          categoryId: 'cat-3',
        }),
      ).toBe(true);
      expect(
        hasConflict(base, makeBase({ categoryId: null }), {
          categoryId: 'cat-3',
        }),
      ).toBe(true);

      expect(
        hasConflict(base, makeBase({ isOutOfStock: true }), {
          isOutOfStock: true,
        }),
      ).toBe(true);

      expect(
        hasConflict(base, makeBase({ name: 'Other' }), { name: 'Mine' }),
      ).toBe(true);
    });
  });

  describe('isApplied', () => {
    it('returns true for an empty patch', () => {
      expect(isApplied(makeBase(), {})).toBe(true);
    });

    it('matches every field when equal including numeric money forms', () => {
      const current = makeBase({
        name: 'Phone',
        price: '100.00',
        priceInTmt: '2000',
        displayPriceTmt: '2050.0',
        salePriceTmt: '1800.00',
        categoryId: 'cat-2',
        dollarRateId: 2,
        isOutOfStock: true,
      });

      expect(
        isApplied(current, {
          name: 'Phone',
          price: '100',
          priceInTmt: '2000.00',
          displayPriceTmt: '2050',
          salePriceTmt: '1800',
          categoryId: 'cat-2',
          dollarRateId: 2,
          isOutOfStock: true,
        }),
      ).toBe(true);
    });

    it('compares displayPriceTmt using regularPriceOf semantics', () => {
      const unpinned = makeBase({ priceInTmt: '2000', displayPriceTmt: null });
      const sameAsTmt = makeBase({
        priceInTmt: '2000',
        displayPriceTmt: '2000',
      });
      const pinned = makeBase({ priceInTmt: '2000', displayPriceTmt: '2100' });

      expect(isApplied(unpinned, { displayPriceTmt: null })).toBe(true);
      expect(isApplied(unpinned, { displayPriceTmt: '2000' })).toBe(true);
      expect(isApplied(sameAsTmt, { displayPriceTmt: null })).toBe(true);
      expect(isApplied(pinned, { displayPriceTmt: null })).toBe(false);
      expect(isApplied(pinned, { displayPriceTmt: '2100.00' })).toBe(true);
      expect(
        isApplied(unpinned, { priceInTmt: '2200', displayPriceTmt: null }),
      ).toBe(false);
      expect(
        isApplied(makeBase({ priceInTmt: '2200', displayPriceTmt: '2200' }), {
          priceInTmt: '2200',
          displayPriceTmt: null,
        }),
      ).toBe(true);
    });

    it('treats null sale as equal to null and unequal to a number', () => {
      expect(
        isApplied(makeBase({ salePriceTmt: null }), { salePriceTmt: null }),
      ).toBe(true);
      expect(
        isApplied(makeBase({ salePriceTmt: '1800' }), { salePriceTmt: null }),
      ).toBe(false);
      expect(
        isApplied(makeBase({ salePriceTmt: null }), { salePriceTmt: '1800' }),
      ).toBe(false);
    });

    it('returns false when any patched field differs', () => {
      const current = makeBase();
      expect(isApplied(current, { price: '100', name: 'Different' })).toBe(
        false,
      );
      expect(isApplied(current, { categoryId: null })).toBe(false);
      expect(isApplied(current, { dollarRateId: null })).toBe(false);
      expect(isApplied(current, { isOutOfStock: true })).toBe(false);
    });
  });
});

describe('POST /api/prices/sheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findManyMock.mockReset();
    requireStaffMock.mockResolvedValue({ userId: 'staff-1', grade: 'ADMIN' });
    findRatesMock.mockResolvedValue([]);
    findCategoriesMock.mockResolvedValue([]);
    updatePricesMock.mockResolvedValue({
      status: 200,
      body: { success: true, message: 'Prices updated' },
    });
    resyncWrittenPricesMock.mockResolvedValue(undefined);
  });

  it('rejects non-POST methods with 405 and sets CORS headers', async () => {
    const { status, body, headers } = await invoke('GET');
    expect(status).toBe(405);
    expect(body).toEqual({ success: false, message: 'Method not allowed' });
    expect(headers['access-control-allow-origin']).toBe('*');
    expect(requireStaffMock).not.toHaveBeenCalled();
  });

  it('stops when staff auth rejects the request', async () => {
    requireStaffMock.mockImplementationOnce((_req, res) => {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return Promise.resolve(null);
    });

    const { status, body } = await invoke('POST', { edits: [] });
    expect(status).toBe(401);
    expect(body.success).toBe(false);
    expect(findManyMock).not.toHaveBeenCalled();
  });

  describe('request body validation', () => {
    const validEdit = (overrides: Record<string, unknown> = {}) => ({
      id: 'p-1',
      base: makeBase(),
      patch: { price: '110' },
      ...overrides,
    });

    it('rejects more than SHEET_SAVE_CHUNK edits', async () => {
      const edits = Array.from({ length: SHEET_SAVE_CHUNK + 1 }, (_, i) =>
        validEdit({ id: `p-${i}` }),
      );
      const { status } = await invoke('POST', { edits });
      expect(status).toBe(400);
    });

    it('rejects duplicate ids', async () => {
      const { status } = await invoke('POST', {
        edits: [validEdit({ id: 'p-1' }), validEdit({ id: 'p-1' })],
      });
      expect(status).toBe(400);
    });

    it('rejects unknown keys in patch such as productId', async () => {
      const { status } = await invoke('POST', {
        edits: [validEdit({ patch: { price: '110', productId: 'prod-2' } })],
      });
      expect(status).toBe(400);

      const { status: markCheckedStatus } = await invoke('POST', {
        edits: [validEdit({ patch: { markChecked: true } })],
      });
      expect(markCheckedStatus).toBe(400);
    });

    it('rejects empty patch', async () => {
      const { status } = await invoke('POST', {
        edits: [validEdit({ patch: {} })],
      });
      expect(status).toBe(400);
    });

    it('rejects invalid price, money strings, and blank names', async () => {
      const badPatches = [
        { price: '0' },
        { price: '0.00' },
        { price: '-5' },
        { price: 'NaN' },
        { price: '1e3' },
        { price: '1,000' },
        { priceInTmt: '-1' },
        { priceInTmt: 'abc' },
        { priceInTmt: '' },
        { displayPriceTmt: '-10' },
        { displayPriceTmt: '1e2' },
        { salePriceTmt: '-1' },
        { salePriceTmt: 'Infinity' },
        { name: '' },
        { name: '   ' },
      ];

      for (const patch of badPatches) {
        const { status } = await invoke('POST', {
          edits: [validEdit({ patch })],
        });
        expect(status).toBe(400);
      }
    });

    it('rejects non-positive or non-finite rate values', async () => {
      for (const badRate of [0, -19.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        const { status } = await invoke('POST', {
          edits: [validEdit({ rate: badRate })],
        });
        expect(status).toBe(400);
      }
    });

    it('accepts legacy NaN in base and valid nullable patch fields', async () => {
      const row = makeRow({ price: 'NaN', priceInTmt: '0' });
      const updated = makeRow({
        price: '10',
        priceInTmt: '0',
        displayPriceTmt: null,
        salePriceTmt: null,
        categoryId: null,
        dollarRateId: null,
      });
      findManyMock
        .mockResolvedValueOnce([row])
        .mockResolvedValueOnce([updated]);

      const { status, body } = await invoke('POST', {
        edits: [
          {
            id: 'p-1',
            base: makeBase({ price: 'NaN', priceInTmt: '0' }),
            patch: {
              price: '10',
              priceInTmt: '0',
              displayPriceTmt: null,
              salePriceTmt: null,
              categoryId: null,
              dollarRateId: null,
            },
          },
        ],
      });

      expect(status).toBe(200);
      expect(body.data.saved).toHaveLength(1);
    });
  });

  it('returns empty result without touching DB when edits is empty', async () => {
    const { status, body } = await invoke('POST', { edits: [] });
    expect(status).toBe(200);
    expect(body).toEqual({
      success: true,
      message: 'Saved',
      data: {
        saved: [],
        conflicts: [],
        missing: [],
        saleInvalid: [],
        choiceGone: [],
      },
    });
    expect(findManyMock).not.toHaveBeenCalled();
    expect(updatePricesMock).not.toHaveBeenCalled();
  });

  it('writes valid edits once and returns re-read rows with product', async () => {
    const before = makeRow();
    const after = makeRow({ price: '120', priceInTmt: '2400' });
    findManyMock.mockResolvedValueOnce([before]).mockResolvedValueOnce([after]);

    const { status, body, res } = await invoke('POST', {
      edits: [
        {
          id: 'p-1',
          base: makeBase(),
          patch: { price: '120', priceInTmt: '2400' },
        },
      ],
    });

    expect(status).toBe(200);
    expect(updatePricesMock).toHaveBeenCalledTimes(1);
    expect(updatePricesMock).toHaveBeenCalledWith(
      'staff-1',
      [{ id: 'p-1', price: '120', priceInTmt: '2400' }],
      res,
      { via: 'price-sheet' },
    );
    expect(findManyMock).toHaveBeenNthCalledWith(2, {
      where: { id: { in: ['p-1'] } },
      include: { product: { select: { id: true, name: true } } },
    });
    expect(body.success).toBe(true);
    expect(body.message).toBe('Saved');
    expect(body.data.saved).toHaveLength(1);
    expect(body.data.saved[0].price).toBe('120');
    expect(body.data.saved[0].product).toEqual({
      id: 'prod-1',
      name: '{"en":"iPhone 16"}',
    });
    expect(body.data.conflicts).toEqual([]);
    expect(body.data.missing).toEqual([]);
    expect(body.data.saleInvalid).toEqual([]);
    expect(body.data.choiceGone).toEqual([]);
    expect(findRatesMock).toHaveBeenCalledWith({ where: { currency: 'TMT' } });
    expect(findCategoriesMock).not.toHaveBeenCalled();
  });

  it('treats already-applied edits as saved without writing (retry)', async () => {
    const alreadySaved = makeRow({ price: '120', priceInTmt: '2400' });
    findManyMock.mockResolvedValueOnce([alreadySaved]);

    const { status, body } = await invoke('POST', {
      edits: [
        {
          id: 'p-1',
          // Base still holds pre-save values; isApplied runs before hasConflict.
          base: makeBase({ price: '100', priceInTmt: '2000' }),
          patch: { price: '120', priceInTmt: '2400' },
        },
      ],
    });

    expect(status).toBe(200);
    expect(updatePricesMock).not.toHaveBeenCalled();
    expect(findManyMock).toHaveBeenCalledTimes(1);
    expect(body.data.saved).toHaveLength(1);
    expect(body.data.saved[0].id).toBe('p-1');
    expect(body.data.conflicts).toEqual([]);
  });

  it('validates salePriceTmt against the post-patch regular price', async () => {
    const row = makeRow({
      id: 'p-1',
      price: '100',
      priceInTmt: '2000',
      displayPriceTmt: '2000',
    });
    const row2 = makeRow({
      id: 'p-2',
      price: '100',
      priceInTmt: '2000',
      displayPriceTmt: '2000',
    });
    const row3 = makeRow({
      id: 'p-3',
      price: '100',
      priceInTmt: '2000',
      displayPriceTmt: '2000',
    });
    const updatedRow2 = makeRow({
      id: 'p-2',
      price: '100',
      priceInTmt: '3000',
      displayPriceTmt: '3000',
      salePriceTmt: '2500',
    });
    findManyMock
      .mockResolvedValueOnce([row, row2, row3])
      .mockResolvedValueOnce([updatedRow2]);

    const { status, body } = await invoke('POST', {
      edits: [
        // Sale equal to regular price -> invalid
        { id: 'p-1', base: makeBase(), patch: { salePriceTmt: '2000' } },
        // Sale below the raised regular price in the same patch -> valid
        {
          id: 'p-2',
          base: makeBase(),
          patch: {
            priceInTmt: '3000',
            displayPriceTmt: '3000',
            salePriceTmt: '2500',
          },
        },
        // Sale of 0 -> invalid
        { id: 'p-3', base: makeBase(), patch: { salePriceTmt: '0' } },
      ],
    });

    expect(status).toBe(200);
    expect(updatePricesMock).toHaveBeenCalledTimes(1);
    expect(updatePricesMock.mock.calls[0][1]).toEqual([
      {
        id: 'p-2',
        priceInTmt: '3000',
        displayPriceTmt: '3000',
        salePriceTmt: '2500',
      },
    ]);
    expect(body.data.saleInvalid).toEqual(['p-1', 'p-3']);
    expect(body.data.saved.map((r: PriceRow) => r.id)).toEqual(['p-2']);
  });

  it('flags saleInvalid when dollarRateId lowers recomputed regular price', async () => {
    const row = makeRow({
      id: 'p-1',
      price: '100',
      priceInTmt: '2000',
      displayPriceTmt: '2000',
      dollarRateId: 1,
    });
    findManyMock.mockResolvedValueOnce([row]);
    findRatesMock.mockResolvedValueOnce([
      { id: 1, rate: 20, isDefault: true },
      { id: 2, rate: 18, isDefault: false },
    ]);

    const { status, body } = await invoke('POST', {
      edits: [
        {
          id: 'p-1',
          base: makeBase(),
          // Under rate 2 (18), 100 USD recomputes to 1800 TMT, so 1900 is invalid.
          patch: { dollarRateId: 2, salePriceTmt: '1900' },
        },
      ],
    });

    expect(status).toBe(200);
    expect(updatePricesMock).not.toHaveBeenCalled();
    expect(body.data.saleInvalid).toEqual(['p-1']);
  });

  it('allows lowering price without touching an existing sale', async () => {
    const row = makeRow({
      priceInTmt: '2000',
      displayPriceTmt: '2000',
      salePriceTmt: '1800',
    });
    const after = makeRow({
      priceInTmt: '1500',
      displayPriceTmt: '1500',
      salePriceTmt: '1800',
    });
    findManyMock.mockResolvedValueOnce([row]).mockResolvedValueOnce([after]);

    const { status, body } = await invoke('POST', {
      edits: [
        {
          id: 'p-1',
          base: makeBase({ salePriceTmt: '1800' }),
          patch: { priceInTmt: '1500', displayPriceTmt: '1500' },
        },
      ],
    });

    expect(status).toBe(200);
    expect(body.data.saleInvalid).toEqual([]);
    expect(body.data.saved).toHaveLength(1);
    expect(updatePricesMock).toHaveBeenCalledTimes(1);
  });

  it('supports partial success across all per-row outcomes in one batch', async () => {
    const appliedRow = makeRow({ id: 'p-applied', name: 'Already Done' });
    const conflictRow = makeRow({
      id: 'p-conflict',
      price: '105',
      priceInTmt: '2100',
      displayPriceTmt: '2100',
      product: { id: 'prod-c', name: '{"en":"Conflict Product"}' },
    });
    const saleBadRow = makeRow({ id: 'p-sale-bad' });
    const writeRowBefore = makeRow({ id: 'p-write' });
    const writeRowAfter = makeRow({ id: 'p-write', price: '130' });

    findManyMock
      .mockResolvedValueOnce([
        appliedRow,
        conflictRow,
        saleBadRow,
        writeRowBefore,
      ])
      .mockResolvedValueOnce([appliedRow, writeRowAfter]);

    const { status, body } = await invoke('POST', {
      edits: [
        { id: 'p-missing', base: makeBase(), patch: { name: 'Ghost' } },
        {
          id: 'p-applied',
          base: makeBase({ name: 'Old' }),
          patch: { name: 'Already Done' },
        },
        {
          id: 'p-conflict',
          base: makeBase({ price: '100' }),
          patch: { price: '115' },
        },
        {
          id: 'p-sale-bad',
          base: makeBase(),
          patch: { salePriceTmt: '2500' },
        },
        {
          id: 'p-write',
          base: makeBase(),
          patch: { price: '130' },
        },
      ],
    });

    expect(status).toBe(200);
    expect(updatePricesMock).toHaveBeenCalledTimes(1);
    expect(updatePricesMock.mock.calls[0][1]).toEqual([
      { id: 'p-write', price: '130' },
    ]);
    expect(body.data.missing).toEqual(['p-missing']);
    expect(body.data.saleInvalid).toEqual(['p-sale-bad']);
    expect(body.data.conflicts).toHaveLength(1);
    expect(body.data.conflicts[0].id).toBe('p-conflict');
    expect(body.data.conflicts[0].product).toEqual({
      id: 'prod-c',
      name: '{"en":"Conflict Product"}',
    });
    expect(body.data.saved.map((r: PriceRow) => r.id)).toEqual([
      'p-applied',
      'p-write',
    ]);
  });

  it('reports choiceGone for missing dollarRateId or deleted categoryId and saves others', async () => {
    const badRateRow = makeRow({ id: 'p-bad-rate' });
    const badCatRow = makeRow({ id: 'p-bad-cat' });
    const goodRow = makeRow({ id: 'p-good' });
    const goodAfter = makeRow({
      id: 'p-good',
      dollarRateId: 2,
      categoryId: 'cat-2',
    });

    findManyMock
      .mockResolvedValueOnce([badRateRow, badCatRow, goodRow])
      .mockResolvedValueOnce([goodAfter]);
    findRatesMock.mockResolvedValueOnce([
      { id: 1, rate: 20, isDefault: true },
      { id: 2, rate: 21, isDefault: false },
    ]);
    findCategoriesMock.mockResolvedValueOnce([{ id: 'cat-2' }]);

    const { status, body } = await invoke('POST', {
      edits: [
        {
          id: 'p-bad-rate',
          base: makeBase(),
          patch: { dollarRateId: 99 },
          rate: 22,
        },
        {
          id: 'p-bad-cat',
          base: makeBase(),
          patch: { categoryId: 'cat-deleted' },
        },
        {
          id: 'p-good',
          base: makeBase(),
          patch: { dollarRateId: 2, categoryId: 'cat-2' },
          rate: 21,
        },
      ],
    });

    expect(status).toBe(200);
    expect(findRatesMock).toHaveBeenCalledTimes(1);
    expect(findRatesMock).toHaveBeenCalledWith({ where: { currency: 'TMT' } });
    expect(findCategoriesMock).toHaveBeenCalledTimes(1);
    expect(findCategoriesMock).toHaveBeenCalledWith({
      where: {
        id: { in: ['cat-deleted', 'cat-2'] },
        deletedAt: null,
      },
      select: { id: true },
    });
    expect(updatePricesMock).toHaveBeenCalledTimes(1);
    expect(updatePricesMock.mock.calls[0][1]).toEqual([
      { id: 'p-good', dollarRateId: 2, categoryId: 'cat-2' },
    ]);
    expect(body.data.choiceGone).toEqual(['p-bad-rate', 'p-bad-cat']);
    expect(body.data.conflicts).toEqual([]);
    expect(body.data.saved.map((r: PriceRow) => r.id)).toEqual(['p-good']);
  });

  it('reports conflicts when edit.rate differs from current applicable rate', async () => {
    const staleRateRow = makeRow({ id: 'p-stale', dollarRateId: 1 });
    const clearToDefaultRow = makeRow({ id: 'p-clear', dollarRateId: 2 });
    const goodRow = makeRow({ id: 'p-ok', dollarRateId: 2 });
    const goodAfter = makeRow({
      id: 'p-ok',
      price: '120',
      priceInTmt: '2520',
      dollarRateId: 2,
    });

    findManyMock
      .mockResolvedValueOnce([staleRateRow, clearToDefaultRow, goodRow])
      .mockResolvedValueOnce([goodAfter]);
    findRatesMock.mockResolvedValueOnce([
      { id: 1, rate: 20, isDefault: true },
      { id: 2, rate: 21, isDefault: false },
    ]);

    const { status, body } = await invoke('POST', {
      edits: [
        // Row's rate 1 is now 20, client derived with 19.5 -> conflict
        {
          id: 'p-stale',
          base: makeBase({ dollarRateId: 1 }),
          patch: { price: '110', priceInTmt: '2145' },
          rate: 19.5,
        },
        // Clearing dollarRateId to null uses default rate (20), not 21 -> conflict
        {
          id: 'p-clear',
          base: makeBase({ dollarRateId: 2 }),
          patch: { dollarRateId: null, priceInTmt: '2100' },
          rate: 21,
        },
        // Row's rate 2 is still 21 -> writes
        {
          id: 'p-ok',
          base: makeBase({ dollarRateId: 2 }),
          patch: { price: '120', priceInTmt: '2520' },
          rate: 21,
        },
      ],
    });

    expect(status).toBe(200);
    expect(updatePricesMock).toHaveBeenCalledTimes(1);
    expect(updatePricesMock.mock.calls[0][1]).toEqual([
      { id: 'p-ok', price: '120', priceInTmt: '2520' },
    ]);
    expect(body.data.conflicts.map((r: PriceRow) => r.id)).toEqual([
      'p-stale',
      'p-clear',
    ]);
    expect(body.data.saved.map((r: PriceRow) => r.id)).toEqual(['p-ok']);
    expect(body.data.choiceGone).toEqual([]);
  });

  it('checks isApplied before edit.rate so retries still count as saved', async () => {
    const alreadySaved = makeRow({
      id: 'p-1',
      price: '120',
      priceInTmt: '2340',
      dollarRateId: 1,
    });
    findManyMock.mockResolvedValueOnce([alreadySaved]);

    const { status, body } = await invoke('POST', {
      edits: [
        {
          id: 'p-1',
          base: makeBase({ price: '100', priceInTmt: '1950' }),
          patch: { price: '120', priceInTmt: '2340' },
          // Even if the server rate has since changed, isApplied wins first.
          rate: 19.5,
        },
      ],
    });

    expect(status).toBe(200);
    expect(updatePricesMock).not.toHaveBeenCalled();
    expect(findRatesMock).toHaveBeenCalledWith({ where: { currency: 'TMT' } });
    expect(body.data.saved.map((r: PriceRow) => r.id)).toEqual(['p-1']);
    expect(body.data.conflicts).toEqual([]);
  });

  it('passes through non-200 responses from updatePrices', async () => {
    findManyMock.mockResolvedValueOnce([makeRow()]);
    updatePricesMock.mockResolvedValueOnce({
      status: 409,
      body: { success: false, message: 'Conflict from write' },
    });

    const { status, body } = await invoke('POST', {
      edits: [{ id: 'p-1', base: makeBase(), patch: { price: '120' } }],
    });

    expect(status).toBe(409);
    expect(body).toEqual({ success: false, message: 'Conflict from write' });
    expect(findManyMock).toHaveBeenCalledTimes(1);
  });

  it('treats null base dollarRateId as the default rate for conflict detection', async () => {
    const defaultRow = makeRow({ id: 'p-default', dollarRateId: 1 });
    const nonDefaultRow = makeRow({ id: 'p-other', dollarRateId: 2 });
    const defaultAfter = makeRow({
      id: 'p-default',
      dollarRateId: 1,
      price: '110',
      priceInTmt: '2200',
    });

    findManyMock
      .mockResolvedValueOnce([defaultRow, nonDefaultRow])
      .mockResolvedValueOnce([defaultAfter]);
    findRatesMock.mockResolvedValueOnce([
      { id: 1, rate: 20, isDefault: true },
      { id: 2, rate: 21, isDefault: false },
    ]);

    const { status, body } = await invoke('POST', {
      edits: [
        {
          id: 'p-default',
          base: makeBase({ dollarRateId: null }),
          patch: { price: '110', priceInTmt: '2200' },
        },
        {
          id: 'p-other',
          base: makeBase({ dollarRateId: null }),
          patch: { price: '110', priceInTmt: '2200' },
        },
      ],
    });

    expect(status).toBe(200);
    expect(updatePricesMock).toHaveBeenCalledTimes(1);
    expect(updatePricesMock.mock.calls[0][1]).toEqual([
      { id: 'p-default', price: '110', priceInTmt: '2200' },
    ]);
    expect(body.data.saved.map((r: PriceRow) => r.id)).toEqual(['p-default']);
    expect(body.data.conflicts.map((r: PriceRow) => r.id)).toEqual(['p-other']);
  });

  it('returns 500 when the database throws', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    findManyMock.mockRejectedValueOnce(new Error('db down'));

    const { status, body } = await invoke('POST', {
      edits: [{ id: 'p-1', base: makeBase(), patch: { price: '120' } }],
    });

    expect(status).toBe(500);
    expect(body).toEqual({ success: false, message: 'serverError' });
    errorSpy.mockRestore();
  });
});
