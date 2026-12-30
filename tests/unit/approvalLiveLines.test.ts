import { withLiveLines } from '@/lib/suggestions/liveLines';
import { describe, expect, it } from 'vitest';

const line = (label: string, from: string | null, locale?: string) => ({
  label,
  ...(locale ? { locale } : {}),
  from,
  to: null as string | null,
});

describe('withLiveLines', () => {
  it('pairs by label and language, not by place', () => {
    expect(
      withLiveLines(
        [
          line('price', '10'),
          line('product', 'Phone'),
          line('name', 'a', 'ru'),
        ],
        [
          line('price', '12'),
          line('sale', '90'),
          line('product', 'Phone'),
          line('name', 'b', 'tk'),
        ],
      ),
    ).toEqual([
      { ...line('price', '10'), live: '12' },
      { ...line('product', 'Phone'), live: 'Phone' },
      { ...line('name', 'a', 'ru'), live: null },
      { ...line('sale', null), live: '90' },
      { ...line('name', null, 'tk'), live: 'b' },
    ]);
  });
});
