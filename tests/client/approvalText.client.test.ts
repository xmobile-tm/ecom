// @vitest-environment jsdom

import ch from '@/i18n/ch.json';
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';
import tk from '@/i18n/tk.json';
import tr from '@/i18n/tr.json';
import { REJECT_PRESETS } from '@/lib/suggestions/apiTypes';
import {
  APPROVAL_STATUS_KEYS,
  useApprovalText,
} from '@/pages/components/admin/approvals/text';
import {
  diffWords,
  likeness,
  Piece,
} from '@/pages/components/admin/approvals/wordDiff';
import { renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { ComponentProps, createElement, ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

/** One side of the diff, without what only the other one has. */
const join = (pieces: Piece[], other: 'gone' | 'new') =>
  pieces
    .filter((piece) => piece.kind !== other)
    .map((piece) => piece.text)
    .join('');
const marked = (pieces: Piece[], kind: 'gone' | 'new') =>
  pieces.filter((piece) => piece.kind === kind).map((piece) => piece.text);

const textFor = (locale: string, messages: Record<string, string>) =>
  renderHook(() => useApprovalText(), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(NextIntlClientProvider, {
        locale,
        messages,
        children,
      } as ComponentProps<typeof NextIntlClientProvider>),
  }).result.current;

describe('diffWords', () => {
  it.each([
    ['', ''],
    ['', 'new text'],
    ['old text', ''],
    ['one two three', 'one 2 three'],
    ['  lead\n\ntwo  spaces ', 'lead\ntwo spaces and more\n'],
    ['a b c d e', 'e d c b a'],
  ])('gives both inputs back exactly: %j -> %j', (from, to) => {
    const diff = diffWords(from, to);
    expect(join(diff, 'new')).toBe(from);
    expect(join(diff, 'gone')).toBe(to);
  });

  it('marks nothing when nothing changed', () => {
    expect(diffWords('same text', 'same text')).toEqual([
      { text: 'same text', kind: 'same' },
    ]);
  });

  it('marks only the changed words', () => {
    const diff = diffWords(
      'Fast phone with good camera and case',
      'Fast phone with great camera and a case',
    );
    expect(marked(diff, 'gone')).toEqual(['good']);
    expect(marked(diff, 'new')).toEqual(['great', ' a']);
  });

  it('shows neighbouring changed words as one piece', () => {
    expect(diffWords('x one two y', 'x three four y')).toEqual([
      { text: 'x ', kind: 'same' },
      { text: 'one two', kind: 'gone' },
      { text: 'three four', kind: 'new' },
      { text: ' y', kind: 'same' },
    ]);
  });

  it('marks the whole differing middle of a very long text', () => {
    const words = (word: string) => Array(3000).fill(word).join(' ');
    const from = `start ${words('a')} same ${words('a')} end`;
    const to = `start ${words('b')} same ${words('b')} end`;
    const diff = diffWords(from, to);
    expect(join(diff, 'gone')).toBe(to);
    expect(diff.map((piece) => piece.kind)).toEqual([
      'same',
      'gone',
      'new',
      'same',
    ]);
  });

  it('tells a small edit from another text', () => {
    expect(
      likeness(diffWords('a good phone', 'a great phone')),
    ).toBeGreaterThan(0.5);
    expect(likeness(diffWords('one two', 'three four'))).toBe(0);
  });
});

describe('useApprovalText', () => {
  const text = textFor('en', en);

  it('translates approval keys and leaves other words alone', () => {
    expect(text.word('approvalFieldName')).toBe('Name');
    expect(text.value('approvalInStock')).toBe('In stock');
    expect(text.value('700')).toBe('700');
    expect(text.name('approvalNoSuchKey')).toBe('approvalNoSuchKey');
    expect(text.value(null)).toBe('Empty');
  });

  it('reads names kept in several languages', () => {
    const name = JSON.stringify({ en: 'Phone', ru: 'Телефон' });
    expect(text.name(name)).toBe('Phone');
    expect(textFor('ru', ru).name(name)).toBe('Телефон');
    expect(textFor('ru', ru).name('{"tr":"Telefon"}')).toBe('Telefon');
    expect(text.name('{}')).toBe('');
    expect(text.name('{broken')).toBe('{broken');
  });

  it('never shows a code as the reason of a failure', () => {
    expect(text.failureReason(null)).toBeNull();
    expect(text.failureReason('emptyField')).toBe(en.emptyField);
    expect(text.failureReason('approvalCheckFailed')).toBe(
      en.approvalCheckFailed,
    );
    expect(text.failureReason('UNKNOWN_ACTION')).toBe(
      en.approvalFailureGeneric,
    );
    expect(text.failureReason('someUnknownKey')).toBe(
      en.approvalFailureGeneric,
    );
    // The server's English sentences are put into the site's language.
    expect(text.failureReason('Price not found')).toBe(en.approvalFailNotFound);
    expect(text.failureReason('Price cm9abc123 not found')).toBe(
      en.approvalFailNotFound,
    );
    expect(text.failureReason('Brand already exists')).toBe(
      en.approvalFailNameTaken,
    );
    expect(text.failureReason('POPULAR_ROOT_LIMIT')).toBe(
      en.categoryHierarchyPopularLimitReached,
    );
    // One it does not know is still shown.
    expect(text.failureReason('Something new happened')).toBe(
      'Something new happened',
    );
  });

  it('translates preset reasons and shows free text as typed', () => {
    expect(text.rejectReason(REJECT_PRESETS.WRONG_PRICE)).toBe('Wrong price');
    expect(text.rejectReason('emptyField')).toBe('emptyField');
    expect(text.rejectReason('Too dear')).toBe('Too dear');
    expect(text.rejectReason(null)).toBeNull();
  });

  it('names statuses and languages', () => {
    expect(text.status('FAILED')).toBe('Half done');
    expect(text.language('ch')).toBe('Çärjowça');
    expect(text.language('xx')).toBe('xx');
  });
});

describe('approval words', () => {
  const keys = [
    ...Object.values(APPROVAL_STATUS_KEYS),
    ...Object.values(REJECT_PRESETS),
    ...[
      'Was',
      'Suggested',
      'Now',
      'SuggestedBy',
      'DecidedBy',
      'ExpiresOn',
      'AuthorDemoted',
      'AuthorDeleted',
      'ReasonLabel',
      'FailureLabel',
      'FailureGeneric',
      'DeletionTitle',
      'ActionApprove',
      'ActionReject',
      'ActionDismiss',
      'ActionWithdraw',
      'ActionCorrect',
      'Select',
      'PicturesBefore',
      'PicturesAfter',
      'PicturesLive',
      'PictureAdded',
      'PictureRemoved',
      'PictureMoved',
      'PictureMain',
      'PictureUnavailable',
      'PicturesNone',
      'ChangesCount',
      'WaitsFor',
      'RejectsAlso',
    ].map((name) => `approval${name}`),
  ];
  const locales: Record<string, Record<string, string>> = {
    en,
    ru,
    tk,
    tr,
    ch,
  };
  const placeholders = (value: string) => value.match(/\{\w+\}/g) ?? [];

  it.each(Object.keys(locales))('are all there in %s', (locale) => {
    keys.forEach((key) => {
      const value = locales[locale][key];
      expect(value, key).toBeTruthy();
      expect(placeholders(value), key).toEqual(
        placeholders(locales.en[key] as string),
      );
    });
  });

  it('are in the Chärjew dialect, not standard Turkmen', () => {
    // The preset reasons are older words; "Surat erbet" is right in both.
    const presets: string[] = Object.values(REJECT_PRESETS);
    const copied = keys.filter(
      (key) =>
        !presets.includes(key) &&
        locales.ch[key].includes(' ') &&
        locales.ch[key] === locales.tk[key],
    );
    expect(copied).toEqual([]);
  });
});
