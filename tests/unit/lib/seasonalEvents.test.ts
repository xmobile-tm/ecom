import {
  activeSeasonalEvent,
  resolveSeasonalEvent,
  SEASONAL_EVENT_SCRIPT,
} from '@/lib/seasonal/events';
import { describe, expect, it } from 'vitest';

describe('activeSeasonalEvent', () => {
  it.each([
    ['2026-12-15T00:00:00+05:00', 'new-year'],
    ['2026-12-31T23:59:00+05:00', 'new-year'],
    ['2027-01-01T00:00:00+05:00', 'new-year'],
    ['2027-01-07T23:59:00+05:00', 'new-year'],
    ['2026-12-14T23:59:00+05:00', null],
    ['2027-01-08T00:00:00+05:00', null],
    ['2027-06-15T12:00:00+05:00', null],
  ])('%s -> %s', (iso, expected) => {
    expect(activeSeasonalEvent(new Date(iso))).toBe(expected);
  });

  it('follows the Ashgabat calendar day, not UTC', () => {
    // 19:00 UTC on Dec 14 is already midnight of Dec 15 in Ashgabat.
    expect(activeSeasonalEvent(new Date('2026-12-14T19:00:00Z'))).toBe(
      'new-year',
    );
    // 18:59 UTC on Jan 7 is still Jan 7 there; 19:00 is Jan 8.
    expect(activeSeasonalEvent(new Date('2027-01-07T18:59:00Z'))).toBe(
      'new-year',
    );
    expect(activeSeasonalEvent(new Date('2027-01-07T19:00:00Z'))).toBeNull();
  });

  it('comes back the next year', () => {
    expect(activeSeasonalEvent(new Date('2027-12-20T12:00:00+05:00'))).toBe(
      'new-year',
    );
  });
});

describe('resolveSeasonalEvent', () => {
  const summer = new Date('2027-06-15T12:00:00+05:00');
  const inSeason = new Date('2026-12-20T12:00:00+05:00');

  it('previews a known event out of season', () => {
    expect(resolveSeasonalEvent(summer, '?event=new-year')).toBe('new-year');
  });

  it('turns an event off with ?event=off', () => {
    expect(resolveSeasonalEvent(inSeason, '?event=off')).toBeNull();
  });

  it('ignores an unknown preview id', () => {
    expect(resolveSeasonalEvent(summer, '?event=nope')).toBeNull();
    expect(resolveSeasonalEvent(inSeason, '?event=nope')).toBe('new-year');
  });
});

describe('SEASONAL_EVENT_SCRIPT', () => {
  // Runs the inline <head> script against a fake page and reports the
  // attribute it set, so it can be checked against resolveSeasonalEvent.
  const runScript = (now: Date, search: string): string | null => {
    let marked: string | null = null;
    const documentStub = {
      documentElement: {
        setAttribute: (name: string, value: string) => {
          expect(name).toBe('data-event');
          marked = value;
        },
      },
    };
    const FixedDate = class extends Date {
      static now() {
        return now.getTime();
      }
    };
    // The script under test is our own constant, run in a stubbed page.
    // eslint-disable-next-line no-new-func
    new Function('document', 'location', 'Date', SEASONAL_EVENT_SCRIPT)(
      documentStub,
      { search },
      FixedDate,
    );
    return marked;
  };

  it('agrees with resolveSeasonalEvent across the year', () => {
    const start = Date.parse('2026-01-01T00:00:00Z');
    for (let hour = 0; hour < 366 * 24; hour += 7) {
      const now = new Date(start + hour * 3600 * 1000);
      expect(runScript(now, '')).toBe(resolveSeasonalEvent(now, ''));
    }
  });

  it('agrees on previews', () => {
    const summer = new Date('2027-06-15T12:00:00+05:00');
    const inSeason = new Date('2026-12-20T12:00:00+05:00');
    expect(runScript(summer, '?event=new-year')).toBe('new-year');
    expect(runScript(inSeason, '?event=off')).toBeNull();
    expect(runScript(summer, '?event=nope')).toBeNull();
  });
});
