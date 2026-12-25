import {
  productSearchTerms,
  productSearchWhere,
} from '@/lib/productSearchWhere';
import { describe, expect, it } from 'vitest';

const fieldsOf = (term: string) => {
  const contains = { contains: term, mode: 'insensitive' };
  const active = { deletedAt: null as Date | null };
  return [
    { name: contains },
    { brand: { name: contains } },
    { categories: { ...active, name: contains } },
    {
      categories: {
        ...active,
        predecessorCategory: { ...active, name: contains },
      },
    },
  ];
};

/** A term that must match under any of `spellings`. */
const fieldsFor = (...spellings: string[]) => ({
  OR: spellings.flatMap(fieldsOf),
});

describe('productSearchWhere', () => {
  it('matches a single word against name, brand and active categories', () => {
    expect(productSearchWhere('Samsung')).toEqual([fieldsFor('samsung')]);
  });

  it('requires every word to match somewhere', () => {
    expect(productSearchWhere('samsung  watch')).toEqual([
      fieldsFor('samsung'),
      fieldsFor('watch'),
    ]);
  });

  it('returns nothing for blank input', () => {
    expect(productSearchWhere('   ')).toEqual([]);
  });

  it('also matches a dotless ı as i, keeping the ı spelling for Turkish names', () => {
    expect(productSearchWhere('redmı note')).toEqual([
      fieldsFor('redmı', 'redmi'),
      fieldsFor('note'),
    ]);
    expect(productSearchWhere('Akıllı')).toEqual([
      fieldsFor('akıllı', 'akilli'),
    ]);
  });
});

describe('productSearchTerms', () => {
  it('drops repeated words', () => {
    expect(productSearchTerms('pro Pro')).toEqual(['pro']);
  });

  it('caps the number of terms', () => {
    expect(productSearchTerms('aa bb cc dd ee ff gg')).toHaveLength(5);
  });

  it('keeps a single letter attached to the word before it', () => {
    expect(productSearchTerms('galaxy s')).toEqual(['galaxy s']);
    expect(productSearchTerms('redmi note 12 c')).toEqual([
      'redmi',
      'note',
      '12 c',
    ]);
  });

  it('keeps words that look like locale keys attached', () => {
    expect(productSearchTerms('iphone en')).toEqual(['iphone en']);
    expect(productSearchTerms('ru case')).toEqual(['ru case']);
  });

  it('searches weak words alone when there is nothing to attach them to', () => {
    expect(productSearchTerms('s')).toEqual(['s']);
    expect(productSearchTerms('s e')).toEqual(['s e']);
  });
});

describe('productSearchTerms: Turkish and decomposed letters', () => {
  it('reads the dotted capital İ as i, not i + a combining dot', () => {
    // What a Turkish keyboard sends when it auto-capitalises "iphone".
    expect(productSearchTerms('\u0130phone 15')).toEqual(['iphone', '15']);
    expect(productSearchTerms('İPHONE')).toEqual(['iphone']);
    expect(productSearchTerms('\u0130nfinix')).not.toContainEqual(
      expect.stringContaining('\u0307'),
    );
  });

  it('composes a decomposed letter into the stored form', () => {
    expect(productSearchTerms('u\u0308ru\u0308n')).toEqual(['\u00fcr\u00fcn']);
  });

  it('leaves the dotless ı itself in the term', () => {
    expect(productSearchTerms('kılıf')).toEqual(['kılıf']);
  });
});

describe('productSearchTerms: characters Postgres cannot store', () => {
  it('drops NUL characters', () => {
    expect(productSearchTerms('iph\u0000one')).toEqual(['iphone']);
  });

  it('drops lone surrogates but keeps paired ones (emoji)', () => {
    expect(productSearchTerms('phone\ud800')).toEqual(['phone']);
    expect(productSearchTerms('\udc00case')).toEqual(['case']);
    expect(productSearchTerms('phone 📱')).toEqual(['phone', '📱']);
  });

  it('yields no terms when nothing storable is left', () => {
    expect(productSearchTerms('\u0000\ud800')).toEqual([]);
  });
});
