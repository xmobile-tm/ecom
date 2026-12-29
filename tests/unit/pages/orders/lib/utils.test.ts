import { afterEach, describe, expect, it, vi } from 'vitest';

import { formatDate } from '@/pages/orders/lib/utils';

describe('formatDate', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns dash for nullish dates', () => {
    expect(formatDate(null, 'web', 'ru')).toBe('-');
    expect(formatDate(undefined, 'mobile', 'ru')).toBe('-');
  });

  it('formats for mobile with en-GB style (day/month/year)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-03-05T15:00:00.000Z'));
    const s = formatDate(new Date('2024-03-05T15:00:00.000Z'), 'mobile', 'en');
    expect(s).toMatch(/05/);
    expect(s).toMatch(/03/);
    expect(s).toMatch(/2024/);
  });

  it('formats for web with en-US style (includes month name)', () => {
    const s = formatDate(new Date('2024-06-12T10:00:00.000Z'), 'web', 'en');
    expect(s).toMatch(/Jun/);
    expect(s).toMatch(/12/);
    expect(s).toMatch(/2024/);
  });

  it('accepts ISO string input', () => {
    const s = formatDate('2022-01-01T00:00:00.000Z', 'web', 'en');
    expect(s).not.toBe('-');
    expect(s.length).toBeGreaterThan(4);
  });

  // The unit project runs with TZ=UTC.
  it.each([
    ['ru', 'web', /^20 дек\. 2026 г\.,? (в )?19:46$/],
    ['ru', 'mobile', /^20\.12\.2026, 19:46$/],
    ['en', 'web', /^Dec 20, 2026,? (at )?07:46\sPM$/],
    ['en', 'mobile', /^20\/12\/2026, 19:46$/],
    ['tr', 'web', /^20 Ara 2026,? 19:46$/],
    ['tk', 'web', /^20 Dek 2026, 19:46$/],
    ['ch', 'web', /^20 Dek 2026, 19:46$/],
    ['tk', 'mobile', /^20\.12\.2026, 19:46$/],
    ['ch', 'mobile', /^20\.12\.2026, 19:46$/],
  ] as const)('follows the site language: %s %s', (locale, platform, out) => {
    expect(formatDate('2026-12-20T19:46:00.000Z', platform, locale)).toMatch(
      out,
    );
  });

  it('can leave the time out', () => {
    const date = '2026-12-20T19:46:00.000Z';
    expect(formatDate(date, 'mobile', 'ru', { withTime: false })).toBe(
      '20.12.2026',
    );
    expect(formatDate(date, 'mobile', 'tk', { withTime: false })).toBe(
      '20.12.2026',
    );
  });
});
