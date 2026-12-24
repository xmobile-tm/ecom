import { describe, expect, it } from 'vitest';

import { isBlankLocaleName, trimLocaleName, trimName } from '@/lib/trimName';

describe('trimName', () => {
  it('drops spaces at both ends only', () => {
    expect(trimName('  iPad Pencil  Pro ')).toBe('iPad Pencil  Pro');
  });
});

describe('trimLocaleName', () => {
  it('trims every language', () => {
    expect(trimLocaleName('{"en":" iPad ","ru":"Айпад  ","tk":"  "}')).toBe(
      '{"en":"iPad","ru":"Айпад","tk":""}',
    );
  });

  it('leaves a clean name exactly as stored', () => {
    const stored = '{ "en": "iPad" }';
    expect(trimLocaleName(stored)).toBe(stored);
  });

  it('trims a plain-text name', () => {
    expect(trimLocaleName(' iPad ')).toBe('iPad');
    expect(trimLocaleName(' 15 ')).toBe('15');
  });
});

describe('isBlankLocaleName', () => {
  it('is blank with only spaces, or a spaces-only English name', () => {
    expect(isBlankLocaleName('   ')).toBe(true);
    expect(isBlankLocaleName('{"en":"  ","ru":""}')).toBe(true);
    expect(isBlankLocaleName('{"en":"  ","ru":"Айпад"}')).toBe(true);
  });

  it('is not blank with a name to keep', () => {
    expect(isBlankLocaleName(' iPad ')).toBe(false);
    expect(isBlankLocaleName('{"en":" iPad","ru":"  "}')).toBe(false);
    expect(isBlankLocaleName('{"ru":"Айпад"}')).toBe(false);
  });
});
