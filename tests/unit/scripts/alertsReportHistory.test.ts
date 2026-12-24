import { describe, expect, it } from 'vitest';

import {
  ashgabatDate,
  formatHistory,
  parseHistory,
  renderTrends,
  signature,
  toHistory,
} from '../../../scripts/alerts-report/history.mjs';

describe('signature', () => {
  it('is the same for one kind of alert with other ids and numbers', () => {
    const alert = (id: string, count: number) =>
      `:rotating_light: *[ERROR]* Notification ${id} failed for ${count}/3 token(s)\n  timeout of ${count}00ms`;
    expect(signature(alert('cmj4k2x9f000108l4h2qg7d3z', 1))).toBe(
      signature(alert('cmj9z8y7x000208l4aaaabbbb', 2)),
    );
    expect(signature('user 3f2b8c1e-1111-4222-8333-444455556666 gone')).toBe(
      'user # gone',
    );
  });

  it('keeps HTTP error codes and ordinary words', () => {
    expect(signature('HTTP 403')).not.toBe(signature('HTTP 500'));
    expect(signature('credentials configuration accessibility')).toBe(
      'credentials configuration accessibility',
    );
  });
});

describe('history', () => {
  it('counts per Ashgabat day and survives a round trip', () => {
    const rows = toHistory([
      { text: 'down 1', at: Date.parse('2026-12-23T18:59:00Z') },
      { text: 'down 2', at: Date.parse('2026-12-23T19:01:00Z') },
      { text: 'down\t3', at: Date.parse('2026-12-23T19:02:00Z') },
    ]);
    expect(rows).toEqual([
      { date: '2026-12-23', count: 1, kind: 'down #' },
      { date: '2026-12-24', count: 2, kind: 'down #' },
    ]);
    expect(parseHistory(formatHistory(rows))).toEqual(rows);
    expect(parseHistory('')).toEqual([]);
  });

  it('uses the Ashgabat date', () => {
    expect(ashgabatDate(Date.parse('2026-12-31T19:00:00Z'))).toBe('2027-01-01');
  });
});

describe('renderTrends', () => {
  const past = [
    { date: '2026-11-01', count: 5, kind: 'timeout' },
    { date: '2026-12-10', count: 2, kind: 'timeout' },
    { date: '2026-12-22', count: 3, kind: 'timeout' },
    { date: '2026-12-23', count: 4, kind: 'timeout' },
  ];

  it('separates new alerts from known ones, most frequent first', () => {
    const current = [
      { date: '2026-12-24', count: 1, kind: 'brand new' },
      { date: '2026-12-23', count: 2, kind: 'timeout' },
      { date: '2026-12-24', count: 6, kind: 'timeout' },
    ];
    expect(renderTrends(past, current, '2026-12-24').split('\n')).toEqual([
      '- 8 now; before that 7 on 2 of the last 7 days, 9 on 3 of the last 30, first 2026-11-01, last 2026-12-23: timeout',
      '- 1 now, never seen before: brand new',
    ]);
  });
});
