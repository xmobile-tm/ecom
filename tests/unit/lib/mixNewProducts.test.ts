import { describe, expect, it } from 'vitest';

import { mixNewProducts } from '@/lib/mixNewProducts';

const ids = (products: { id: string }[]) => products.map(({ id }) => id);
const group = (...productIds: string[]) => productIds.map((id) => ({ id }));

describe('mixNewProducts', () => {
  it('takes two from each category in turn, in the categories’ order', () => {
    const mixed = mixNewProducts(
      [group('p1', 'p2', 'p3'), group('l1', 'l2', 'l3'), group('a1', 'a2')],
      2,
    );

    expect(ids(mixed)).toEqual(['p1', 'p2', 'l1', 'l2', 'a1', 'a2']);
  });

  it('lets a thin category give what it has', () => {
    const mixed = mixNewProducts([group('p1'), group(), group('a1', 'a2')], 2);

    expect(ids(mixed)).toEqual(['p1', 'a1', 'a2']);
  });

  it('passes over products shown elsewhere and still takes two', () => {
    const mixed = mixNewProducts(
      [group('p1', 'p2', 'p3'), group('l1', 'l2')],
      2,
      ['p1'],
    );

    expect(ids(mixed)).toEqual(['p2', 'p3', 'l1', 'l2']);
  });

  it('never shows a product twice', () => {
    const mixed = mixNewProducts([group('p1', 'p2', 'p1', 'p3')], 3);

    expect(ids(mixed)).toEqual(['p1', 'p2', 'p3']);
  });

  it('gives nothing for no categories', () => {
    expect(mixNewProducts([], 2)).toEqual([]);
  });
});
