import { CATEGORY_SLUG_TAKEN } from '@/lib/categoryWrites';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  isSentForApproval,
  reportHelperRefusal,
} from '@/pages/lib/helperRefusal';
import { serverMessageKey } from '@/pages/lib/serverMessageKey';

import ch from '@/i18n/ch.json';
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';
import tk from '@/i18n/tk.json';
import tr from '@/i18n/tr.json';

const sent = { success: false, code: 'SENT_FOR_APPROVAL' };

describe('isSentForApproval', () => {
  it('knows the 202 answer and the Error thrown from it', () => {
    expect(isSentForApproval(sent)).toBe(true);
    const reported = reportHelperRefusal(sent);
    expect(isSentForApproval(reported)).toBe(true);
    expect(isSentForApproval(new Error('helperSentForApproval'))).toBe(true);
  });

  it('is false for every other answer', () => {
    expect(isSentForApproval({ code: 'HELPER_NEEDS_APPROVAL' })).toBe(false);
    expect(isSentForApproval(new Error('helperNothingChanged'))).toBe(false);
    expect(isSentForApproval({ success: true })).toBe(false);
    expect(isSentForApproval(undefined)).toBe(false);
  });
});

describe('serverMessageKey', () => {
  it.each([
    ['Product not found', 'productNotFound'],
    ['Cannot move a category under its own descendant', 'approvalFailCycle'],
    ['Price 1b2c not found', 'priceNotFound'],
    ['brandRequired', 'brandRequired'],
    ['POPULAR_ROOT_LIMIT', 'categoryHierarchyPopularLimitReached'],
    [CATEGORY_SLUG_TAKEN, 'categorySlugTaken'],
    [
      'The image is larger than 40 megapixels; send a smaller one',
      'imageTooLarge',
    ],
  ])('%s', (message, key) => {
    expect(serverMessageKey(message)).toBe(key);
  });

  it('answers null for what it does not know', () => {
    expect(serverMessageKey('Something else')).toBeNull();
    expect(serverMessageKey('constructor')).toBeNull();
    expect(serverMessageKey(undefined)).toBeNull();
  });

  it('only gives keys every language has', () => {
    // Every quoted key of the module is one it can answer with.
    const source = readFileSync('src/pages/lib/serverMessageKey.ts', 'utf8');
    const keys = [...source.matchAll(/'([a-z]+[A-Z][A-Za-z]+)'/g)].map(
      (match) => match[1],
    );
    expect(keys.length).toBeGreaterThan(30);
    [en, ru, tk, tr, ch].forEach((messages) => {
      expect(keys.filter((key) => !(key in messages))).toEqual([]);
    });
  });
});
