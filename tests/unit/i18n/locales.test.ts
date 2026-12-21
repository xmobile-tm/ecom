import ch from '@/i18n/ch.json';
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';
import tk from '@/i18n/tk.json';
import tr from '@/i18n/tr.json';
import { describe, expect, it } from 'vitest';

const all = { en, ru, tk, tr, ch } as Record<string, Record<string, string>>;

describe('locale files', () => {
  // Alphabet-picker labels exist only for the languages that use them.
  const perLanguage = /^(lowercase|uppercase)(Russian|Turkmen)Al/;
  const shared = (o: object) =>
    Object.keys(o)
      .filter((k) => !perLanguage.test(k))
      .sort();
  const enKeys = shared(en);

  it.each(Object.keys(all))('%s has exactly the same keys as en', (name) => {
    expect(shared(all[name])).toEqual(enKeys);
  });

  it('ch has no Cyrillic', () => {
    const bad = Object.entries(ch).filter(([, v]) =>
      /[А-Яа-яЁё]/.test(String(v)),
    );
    expect(bad.map(([k]) => k)).toEqual([]);
  });

  it('ch differs from tk for the admin panel labels', () => {
    ['adminPanel', 'adminNavPriceList', 'adminNavColors'].forEach((key) => {
      expect(all.ch[key], key).not.toBe(all.tk[key]);
    });
  });
});
