import { describe, expect, it, vi } from 'vitest';

import {
  LOAD_BUCKETS,
  LOAD_PERCENTILE,
  MAX_LOAD_MS,
} from '@/lib/analytics/loadTimes';
import {
  bucketPercentile,
  performanceRollups,
} from '@/lib/analytics/metrics/performance';
import { toPoints } from '@/lib/analytics/metrics/sql';

import { createRng } from '../../../../scripts/analytics/generate';

vi.mock('@/lib/dbClient', () => ({ default: {} }));

const counts = (entries: Record<string, number>) =>
  new Map(Object.entries(entries).map(([k, v]) => [Number(k), v]));

describe('LOAD_BUCKETS', () => {
  it('is strictly ascending and ends at the longest timing', () => {
    LOAD_BUCKETS.slice(1).forEach((bound, i) =>
      expect(bound).toBeGreaterThan(LOAD_BUCKETS[i]),
    );
    expect(LOAD_BUCKETS[LOAD_BUCKETS.length - 1]).toBe(MAX_LOAD_MS);
  });
});

describe('bucketPercentile', () => {
  it('is null without samples', () => {
    expect(bucketPercentile(new Map())).toBeNull();
    expect(bucketPercentile(counts({ 100: 0, 1200: 0 }))).toBeNull();
  });

  it('interpolates inside the bucket the rank falls in', () => {
    // 1000–1200, three quarters of the way.
    expect(bucketPercentile(counts({ 1200: 4 }))).toBe(1150);
    // The first bucket starts at 0.
    expect(bucketPercentile(counts({ 100: 1 }))).toBe(75);
    // Rank 1.5: one below, half-way through the one in 1200–1400.
    expect(bucketPercentile(counts({ 100: 1, 1400: 1 }))).toBe(1300);
    expect(bucketPercentile(counts({ [MAX_LOAD_MS]: 1 }))).toBe(240_000);
  });

  it('stays in the lower bucket when the rank is exactly its last sample', () => {
    expect(bucketPercentile(counts({ 100: 3, 5000: 1 }))).toBe(100);
  });

  it('takes other percentiles, up to both ends', () => {
    const c = counts({ 100: 1, 1400: 1 });
    expect(bucketPercentile(c, 0)).toBe(0);
    expect(bucketPercentile(c, 0.5)).toBe(100);
    expect(bucketPercentile(c, 1)).toBe(1400);
  });

  it('returns whole milliseconds', () => {
    expect(bucketPercentile(counts({ 100: 7, 200: 6 }))).toBe(146); // 145.83
  });

  it('ignores counts under anything but a known bound', () => {
    const c = counts({ 1200: 4, 1234: 1000, 999999: 1000, garbage: 1000 });
    expect(bucketPercentile(c)).toBe(1150);
    expect(bucketPercentile(counts({ 1234: 5, garbage: 5 }))).toBeNull();
  });

  it('is close to the exact percentile on realistic samples', () => {
    const rng = createRng(42);
    const normal = () =>
      Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
    const bucketOf = (ms: number) => LOAD_BUCKETS.find((b) => ms <= b)!;
    /** Postgres' percentile_cont. */
    const exactPercentile = (samples: number[]) => {
      const sorted = [...samples].sort((a, b) => a - b);
      const at = LOAD_PERCENTILE * (sorted.length - 1);
      const lo = Math.floor(at);
      const hi = Math.min(lo + 1, sorted.length - 1);
      return sorted[lo] + (at - lo) * (sorted[hi] - sorted[lo]);
    };

    const errors = Array.from({ length: 200 }, () => {
      const median = 150 + rng() * 4000;
      const sigma = 0.3 + rng() * 0.6;
      const samples = Array.from({ length: 300 }, () =>
        Math.min(MAX_LOAD_MS, Math.round(median * Math.exp(sigma * normal()))),
      );
      const c = new Map<number, number>();
      samples.forEach((ms) =>
        c.set(bucketOf(ms), (c.get(bucketOf(ms)) ?? 0) + 1),
      );
      const exact = exactPercentile(samples);
      return Math.abs(bucketPercentile(c)! - exact) / exact;
    });
    const mean = errors.reduce((a, b) => a + b, 0) / errors.length;
    expect(mean).toBeLessThan(0.02);
    expect(Math.max(...errors)).toBeLessThan(0.1);
  });
});

describe('load time rollup', () => {
  it('is one statement that needs raw events', () => {
    expect(performanceRollups).toHaveLength(1);
    const [rollup] = performanceRollups;
    expect(rollup.metrics).toEqual([
      'load_ttfb',
      'load_fcp',
      'load_lcp',
      'load_nav',
      'load_app_start',
    ]);
    // Not 'orders': days without raw events must be skipped, not zeroed.
    expect(rollup.reads).toEqual(['events']);
    const statements = rollup.build('2026-11-27');
    expect(statements).toHaveLength(1);
    // The day's events are read once.
    expect(statements[0].sql.match(/FROM "AnalyticsEvent"/g)).toHaveLength(1);
    expect(statements[0].values).toEqual(
      expect.arrayContaining([...LOAD_BUCKETS]),
    );
  });
});

describe('toPoints', () => {
  const values = new Map([['2026-11-02', 5]]);

  it('fills periods without a value with 0 unless told otherwise', () => {
    expect(toPoints(values, '2026-11-02', '2026-11-03', 'day')).toEqual([
      { period: '2026-11-02', value: 5 },
      { period: '2026-11-03', value: 0 },
    ]);
    expect(toPoints(values, '2026-11-02', '2026-11-10', 'week', null)).toEqual([
      { period: '2026-11-02', value: 5 },
      { period: '2026-11-09', value: null, partial: { days: 2, of: 7 } },
    ]);
  });
});
