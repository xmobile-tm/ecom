import { describe, expect, test } from 'vitest';

import type { PriceSnapshot } from '@/lib/priceActivity';
import {
  mergePriceChanges,
  ownedPriceIds,
  planPriceLinks,
} from '@/lib/productPriceLinks';

describe('ownedPriceIds', () => {
  test('takes every variant tag price, deduped, and ignores the base price', () => {
    expect(
      ownedPriceIds('[base]', [
        '128gb [p1]{red}',
        '256gb [p2]',
        '512gb [p1]{blue}',
        'no price here{red}',
      ]).sort(),
    ).toEqual(['p1', 'p2']);
  });

  test('a base price repeating a removed variant price is not owned', () => {
    // The 512 GB price came off its tag but is still the base price.
    expect(ownedPriceIds('[p512]', ['256gb [p256]', '512gb'])).toEqual([
      'p256',
    ]);
  });

  test('falls back to the base price when no tag carries one', () => {
    expect(ownedPriceIds('[base]', [])).toEqual(['base']);
    expect(ownedPriceIds('[base]', ['128gb{red}', ''])).toEqual(['base']);
  });

  test('accepts a bare-id base price from older rows', () => {
    expect(ownedPriceIds('bare-id', [])).toEqual(['bare-id']);
  });

  test('returns nothing for an empty or missing base price', () => {
    expect(ownedPriceIds('', [])).toEqual([]);
    expect(ownedPriceIds(null, [])).toEqual([]);
  });
});

describe('planPriceLinks', () => {
  test('releases an owned price the product stopped referencing', () => {
    // The reported bug: a wrong pick, removed again, stayed owned.
    const plan = planPriceLinks({
      productId: 'A',
      previousIds: ['wrong'],
      nextIds: [],
      rows: [{ id: 'wrong', productId: 'A' }],
    });
    expect(plan).toEqual({ claim: [], release: ['wrong'], conflicts: [] });
  });

  test('claims a referenced price nobody owns', () => {
    const plan = planPriceLinks({
      productId: 'A',
      previousIds: [],
      nextIds: ['free'],
      rows: [{ id: 'free', productId: null }],
    });
    expect(plan).toEqual({ claim: ['free'], release: [], conflicts: [] });
  });

  test('refuses a newly referenced price another product owns', () => {
    const plan = planPriceLinks({
      productId: 'A',
      previousIds: [],
      nextIds: ['taken'],
      rows: [{ id: 'taken', productId: 'B' }],
    });
    expect(plan.conflicts).toEqual(['taken']);
  });

  test('leaves a price shared before ownership existed alone', () => {
    const plan = planPriceLinks({
      productId: 'A',
      previousIds: ['shared'],
      nextIds: ['shared'],
      rows: [{ id: 'shared', productId: 'B' }],
    });
    expect(plan).toEqual({ claim: [], release: [], conflicts: [] });
  });

  test('a product not created yet releases nothing', () => {
    const plan = planPriceLinks({
      productId: null,
      previousIds: [],
      nextIds: ['free'],
      rows: [
        { id: 'free', productId: null },
        { id: 'other', productId: null },
      ],
    });
    expect(plan).toEqual({ claim: ['free'], release: [], conflicts: [] });
  });

  test('keeps a price it still references and already owns', () => {
    const plan = planPriceLinks({
      productId: 'A',
      previousIds: ['mine'],
      nextIds: ['mine'],
      rows: [{ id: 'mine', productId: 'A' }],
    });
    expect(plan).toEqual({ claim: [], release: [], conflicts: [] });
  });
});

describe('mergePriceChanges', () => {
  const snap = (
    id: string,
    productId: string | null,
    categoryId: string | null,
  ): PriceSnapshot => ({
    id,
    name: id,
    price: '1',
    priceInTmt: '20',
    displayPriceTmt: null,
    salePriceTmt: null,
    productId,
    categoryId,
    dollarRateId: null,
    outOfStockAt: null,
  });

  test('a price claimed and moved in one save is one change, end to end', () => {
    const merged = mergePriceChanges(
      [{ before: snap('p', null, 'old'), after: snap('p', 'A', 'old') }],
      [{ before: snap('p', 'A', 'old'), after: snap('p', 'A', 'new') }],
    );
    expect(merged).toEqual([
      { before: snap('p', null, 'old'), after: snap('p', 'A', 'new') },
    ]);
  });

  test('keeps changes that only one batch carries', () => {
    const released = {
      before: snap('r', 'A', 'old'),
      after: snap('r', null, 'old'),
    };
    const moved = {
      before: snap('m', 'A', 'old'),
      after: snap('m', 'A', 'new'),
    };
    expect(mergePriceChanges([released], [moved])).toEqual([released, moved]);
  });
});
