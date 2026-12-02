import { describe, expect, it } from 'vitest';

import {
  applyPriceEdit,
  cachedPriceFrom,
  derivedDisplayFrom,
  DISPLAY_PRICE_STEP,
  displayPriceOf,
  displayPriceOrNull,
  displayTmtFromUsd,
  pricesFromUsd,
  pricesPinned,
  roundToDisplayTmt,
  oldPriceOf,
  salePercentOf,
  tmtFromUsd,
} from '@/pages/lib/priceDisplay';

describe('roundToDisplayTmt', () => {
  it.each([
    [1282.2, 1290],
    [1282, 1290],
    [1290, 1290],
    [1291, 1300],
    [47.3, 50],
    [50, 50],
    [10, 10],
    [1, 10],
    [0, 0],
  ])('rounds %s up to %s', (input, expected) => {
    expect(roundToDisplayTmt(input)).toBe(expected);
  });

  // 50 * 19.6 is 980.0000000000001, so a bare ceil would bill 990.
  it('does not ratchet a price that lands exactly on a step', () => {
    expect(roundToDisplayTmt(tmtFromUsd(50, 19.6))).toBe(980);
    expect(displayTmtFromUsd(50, 19.6)).toBe(980);
  });

  it('is idempotent', () => {
    [0, 1, 47.3, 980, 1282.2, 1290, 1291, 99999].forEach((value) => {
      const once = roundToDisplayTmt(value);
      expect(roundToDisplayTmt(once)).toBe(once);
    });
  });

  it('composes with tmtFromUsd', () => {
    const cases: [number, number][] = [
      [65.42, 19.6],
      [50, 19.6],
      [18.88, 19.6],
      [100, 19.6],
      [0.5, 19.6],
      [1234.56, 3.5],
    ];
    cases.forEach(([usd, rate]) => {
      expect(displayTmtFromUsd(usd, rate)).toBe(roundToDisplayTmt(usd * rate));
    });
  });

  it('exposes the step it rounds to', () => {
    expect(DISPLAY_PRICE_STEP).toBe(10);
  });
});

describe('displayPriceOf', () => {
  it('returns the display price when one is stored', () => {
    expect(
      displayPriceOf({
        priceInTmt: '1282',
        displayPriceTmt: '1290',
        oldPriceTmt: null,
        outOfStockAt: null,
      }),
    ).toBe('1290');
  });

  it('returns the stored string verbatim rather than reformatting it', () => {
    // A pinned price reaches the customer exactly as the admin typed it.
    expect(
      displayPriceOf({
        priceInTmt: '1282',
        displayPriceTmt: '1290.00',
        oldPriceTmt: null,
        outOfStockAt: null,
      }),
    ).toBe('1290.00');
    expect(
      displayPriceOf({
        priceInTmt: '1282',
        displayPriceTmt: ' 1290 ',
        oldPriceTmt: null,
        outOfStockAt: null,
      }),
    ).toBe('1290');
  });

  // The state every row is in until the dollar rate is next updated, so this is
  // what guarantees the migration moves no prices.
  it.each([
    ['null (not computed yet)', null],
    ['empty', ''],
    ['whitespace', '   '],
    ['zero', '0'],
    ['negative', '-5'],
    ['non-numeric', 'abc'],
  ])(
    'falls back to priceInTmt when the display price is %s',
    (_label, stored) => {
      expect(
        displayPriceOf({
          priceInTmt: '1282',
          displayPriceTmt: stored,
          oldPriceTmt: null,
          outOfStockAt: null,
        }),
      ).toBe('1282');
    },
  );
});

describe('displayPriceOrNull', () => {
  it('passes null and undefined through', () => {
    expect(displayPriceOrNull(null)).toBeNull();
    expect(displayPriceOrNull(undefined)).toBeNull();
  });

  it('resolves a row like displayPriceOf does', () => {
    expect(
      displayPriceOrNull({
        priceInTmt: '1282',
        displayPriceTmt: '1290',
        oldPriceTmt: null,
        outOfStockAt: null,
      }),
    ).toBe('1290');
  });
});

describe('write helpers', () => {
  it('pricesFromUsd derives both columns from dollars', () => {
    // 65.42 * 19.6 = 1282.232 -> 1283 whole manat -> 1290 shown.
    expect(pricesFromUsd(65.42, 19.6)).toEqual({
      priceInTmt: '1283',
      displayPriceTmt: '1290',
    });
  });

  it('pricesPinned stores a hand-typed manat price to both columns unrounded', () => {
    expect(pricesPinned('1283')).toEqual({
      priceInTmt: '1283',
      displayPriceTmt: '1283',
    });
  });

  it('a pinned price survives displayPriceOf unrounded', () => {
    expect(
      displayPriceOf({
        ...pricesPinned('1283'),
        oldPriceTmt: null,
        outOfStockAt: null,
      }),
    ).toBe('1283');
  });
});

describe('cachedPriceFrom', () => {
  it('resolves the shown price as a number for the Product cache', () => {
    expect(
      cachedPriceFrom({
        priceInTmt: '1283',
        displayPriceTmt: '1290',
        oldPriceTmt: null,
        outOfStockAt: null,
      }),
    ).toBe(1290);
  });

  it('falls back to the exact manat when nothing is stored yet', () => {
    expect(
      cachedPriceFrom({
        priceInTmt: '1283',
        displayPriceTmt: null,
        oldPriceTmt: null,
        outOfStockAt: null,
      }),
    ).toBe(1283);
  });

  it('returns null when there is nothing numeric to cache', () => {
    expect(cachedPriceFrom(null)).toBeNull();
    expect(cachedPriceFrom(undefined)).toBeNull();
    expect(
      cachedPriceFrom({
        priceInTmt: 'not-a-price',
        displayPriceTmt: null,
        oldPriceTmt: null,
        outOfStockAt: null,
      }),
    ).toBeNull();
  });
});

describe('derivedDisplayFrom', () => {
  it('rounds a stored manat figure up to the nearest 10', () => {
    expect(derivedDisplayFrom('1282.23')).toBe('1290');
    expect(derivedDisplayFrom('1290')).toBe('1290');
  });

  it('returns null for a figure that is not a number', () => {
    expect(derivedDisplayFrom('call for price')).toBeNull();
    expect(derivedDisplayFrom('')).toBeNull();
  });

  // Guard: an earlier revision rounded the manat when a price was created.
  it('does not touch the value it was derived from', () => {
    const priceInTmt = '1282.23';
    expect(derivedDisplayFrom(priceInTmt)).toBe('1290');
    expect(priceInTmt).toBe('1282.23');
  });
});

describe('sales from the old price', () => {
  const row = (
    oldPriceTmt: string | null,
    displayPriceTmt: string | null = '1000',
    priceInTmt = '995',
  ) => ({
    priceInTmt,
    displayPriceTmt,
    oldPriceTmt,
    outOfStockAt: null as Date | null,
  });

  it('is active above the current price and returned as stored', () => {
    expect(oldPriceOf(row('1250.00'))).toBe('1250.00');
    expect(oldPriceOf(row(' 1250 '))).toBe('1250');
    // The customer always pays the current price.
    expect(displayPriceOf(row('1250.00'))).toBe('1000');
    expect(cachedPriceFrom(row('1250'))).toBe(1000);
  });

  it.each([
    ['null', null],
    ['empty', ''],
    ['zero', '0'],
    ['negative', '-5'],
    ['non-numeric', 'abc'],
    ['exponent notation', '1e4'],
    ['a decimal comma', '1250,5'],
    ['equal to the current price', '1000'],
    ['below the current price', '900'],
  ])('is no sale when %s', (_label, stored) => {
    expect(oldPriceOf(row(stored))).toBeNull();
    expect(salePercentOf(row(stored))).toBeNull();
    expect(displayPriceOf(row(stored))).toBe('1000');
  });

  it('is no sale while the row is sold out', () => {
    const soldOut = { ...row('1250'), outOfStockAt: new Date() };
    expect(oldPriceOf(soldOut)).toBeNull();
    expect(salePercentOf(soldOut)).toBeNull();
    expect(displayPriceOf(soldOut)).toBe('1000');
  });

  it('compares against priceInTmt when no display price is stored', () => {
    expect(oldPriceOf(row('996', null))).toBe('996');
    expect(oldPriceOf(row('995', null))).toBeNull();
  });

  it('is no sale when the current price is not a number', () => {
    expect(oldPriceOf(row('5', null, 'call'))).toBeNull();
  });

  it.each([
    ['1250', 20],
    // (100 - 71) / 100 is 28.999999999999996 in floating point.
    ['1000', null],
    ['1111.12', 10],
    ['1010', 1],
    ['200000', 99],
  ])('shows old %s over 1000 as %s percent', (old, percent) => {
    expect(salePercentOf(row(old))).toBe(percent);
  });

  it('floors without floating point drift', () => {
    // 100 -> 71 is exactly 29 percent off, not 28.
    expect(salePercentOf({ ...row('100', '71'), priceInTmt: '71' })).toBe(29);
  });

  it('is left alone by the write helpers', () => {
    expect(pricesFromUsd(50, 19.6)).not.toHaveProperty('oldPriceTmt');
    expect(pricesPinned('1000')).not.toHaveProperty('oldPriceTmt');
  });
});

describe('applyPriceEdit', () => {
  it('first edit down from no old price makes the previous price the old one', () => {
    expect(applyPriceEdit({ previous: 1000, next: 900, storedOld: null })).toBe(
      '1000',
    );
  });

  it('raising the price makes the new price the old one too, ending the sale', () => {
    expect(
      applyPriceEdit({ previous: 1000, next: 1100, storedOld: null }),
    ).toBe('1100');
  });

  it('lowering again keeps the original old price', () => {
    expect(applyPriceEdit({ previous: 900, next: 800, storedOld: 1000 })).toBe(
      '1000',
    );
  });

  it('raising above the old price ends the sale', () => {
    // old becomes the new price 1100, so there is no sale.
    expect(applyPriceEdit({ previous: 900, next: 1100, storedOld: 1000 })).toBe(
      '1100',
    );
  });

  it('raising but staying below the old price keeps the sale', () => {
    expect(applyPriceEdit({ previous: 800, next: 950, storedOld: 1000 })).toBe(
      '1000',
    );
  });

  it('an equal price leaves no sale without an old price', () => {
    expect(
      applyPriceEdit({ previous: 1000, next: 1000, storedOld: null }),
    ).toBe('1000');
  });

  it('an equal price keeps an existing sale', () => {
    expect(applyPriceEdit({ previous: 900, next: 900, storedOld: 1000 })).toBe(
      '1000',
    );
  });

  it('returns null when there is no usable price at all', () => {
    expect(
      applyPriceEdit({ previous: 0, next: 50, storedOld: null }),
    ).toBeNull();
  });
});
