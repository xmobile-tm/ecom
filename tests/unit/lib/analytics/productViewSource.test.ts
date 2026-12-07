import { describe, expect, it } from 'vitest';

import { events, splitEntity } from '@/lib/analytics/events';

const PRODUCT_ID = '3f2c1d4e-5b6a-4c7d-8e9f-0a1b2c3d4e5f';

describe('product_view source (issue #533)', () => {
  it('accepts a view without a source, as before', () => {
    expect(events.product_view.parse({ productId: PRODUCT_ID })).toEqual({
      productId: PRODUCT_ID,
    });
  });

  it("accepts source 'feed'", () => {
    expect(
      events.product_view.parse({ productId: PRODUCT_ID, source: 'feed' }),
    ).toEqual({ productId: PRODUCT_ID, source: 'feed' });
  });

  it.each([['home'], [''], [42], [null], [{ x: 1 }]])(
    'drops an unknown source %j but keeps the view',
    (source) => {
      const parsed = events.product_view.safeParse({
        productId: PRODUCT_ID,
        source,
      });
      expect(parsed.success).toBe(true);
      expect(parsed.data?.source).toBeUndefined();
    },
  );

  it('still rejects a bad product id', () => {
    expect(
      events.product_view.safeParse({ productId: 'nope', source: 'feed' })
        .success,
    ).toBe(false);
  });

  it('stores the source in props and the id in entityId', () => {
    expect(
      splitEntity('product_view', { productId: PRODUCT_ID, source: 'feed' }),
    ).toEqual({ entityId: PRODUCT_ID, props: { source: 'feed' } });
    expect(
      splitEntity('product_view', { productId: PRODUCT_ID, source: undefined }),
    ).toEqual({ entityId: PRODUCT_ID, props: null });
  });
});
