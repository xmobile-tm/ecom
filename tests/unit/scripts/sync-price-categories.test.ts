import { describe, expect, test } from 'vitest';

import { planPriceCategoryMoves } from '../../../scripts/sync-price-categories';

const owner = (categoryId: string, deletedAt: Date | null = null) => ({
  id: 'product-1',
  categoryId,
  deletedAt,
});

describe('planPriceCategoryMoves', () => {
  test('moves a price left behind in its product’s old category', () => {
    expect(
      planPriceCategoryMoves([
        {
          id: 'price-1',
          name: '128 GB',
          categoryId: 'phones',
          product: owner('tablets'),
        },
      ]),
    ).toEqual([
      {
        id: 'price-1',
        name: '128 GB',
        productId: 'product-1',
        from: 'phones',
        to: 'tablets',
      },
    ]);
  });

  test('moves an uncategorized price into its product’s category', () => {
    expect(
      planPriceCategoryMoves([
        { id: 'p', name: 'p', categoryId: null, product: owner('tablets') },
      ]).map(({ from, to }) => [from, to]),
    ).toEqual([[null, 'tablets']]);
  });

  test('leaves prices that already match, have no owner, or belong to a deleted product', () => {
    expect(
      planPriceCategoryMoves([
        {
          id: 'same',
          name: '',
          categoryId: 'phones',
          product: owner('phones'),
        },
        { id: 'pool', name: '', categoryId: 'phones', product: null },
        {
          id: 'gone',
          name: '',
          categoryId: 'phones',
          product: owner('tablets', new Date()),
        },
      ]),
    ).toEqual([]);
  });
});
