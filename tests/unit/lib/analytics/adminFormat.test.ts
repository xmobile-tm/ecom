import { describe, expect, it } from 'vitest';

import {
  formatTick,
  formatValue,
  kpiDelta,
} from '@/pages/admin/analytics/format';

describe('times (ms) on the dashboard', () => {
  it.each([
    ['en', '1.8 s', '0.35 s'],
    ['ru', '1,8 с', '0,35 с'],
    ['tk', '1,8 sek', '0,35 sek'],
    ['tr', '1,8 sn', '0,35 sn'],
    ['ch', '1,8 sek', '0,35 sek'],
  ])('shows seconds in %s', (locale, overASecond, underASecond) => {
    expect(formatValue(1840, 'ms', locale)).toBe(overASecond);
    expect(formatValue(350, 'ms', locale)).toBe(underASecond);
  });

  it('uses Russian, the default language, for an unknown locale', () => {
    expect(formatValue(1840, 'ms', undefined)).toBe('1,8 с');
    expect(formatValue(1840, 'ms', 'xx')).toBe('1,8 с');
  });

  it.each([
    [75, '0.08 s'],
    [999, '1 s'],
    [1000, '1 s'],
    [2000, '2 s'],
    [12_340, '12.3 s'],
    [300_000, '300 s'],
  ])('rounds %d ms to %s', (value, expected) => {
    expect(formatValue(value, 'ms', 'en')).toBe(expected);
  });

  it.each([
    ['narrow', [1000, 1050, 1100, 1150], ['1 s', '1.05 s', '1.1 s', '1.15 s']],
    ['fast', [0, 50, 100, 150], ['0 s', '0.05 s', '0.1 s', '0.15 s']],
    ['usual', [0, 500, 1000, 1500], ['0 s', '0.5 s', '1 s', '1.5 s']],
    ['slow', [0, 50_000, 100_000], ['0 s', '50 s', '100 s']],
  ])('gives each tick of a %s axis its own label', (_name, ticks, labels) => {
    expect(ticks.map((tick) => formatTick(tick, 'ms', 'en'))).toEqual(labels);
  });

  it('compares times relatively, in the direction the number moved', () => {
    expect(kpiDelta(1500, 2000, 'ms', 'en')).toEqual({
      direction: 'down',
      text: '−25%',
      magnitude: '25%',
      points: false,
    });
    expect(kpiDelta(1500, null, 'ms', 'en')).toBeNull();
  });
});

describe('other units', () => {
  it('are formatted as before', () => {
    expect(formatValue(84_500, 'tmt', 'en')).toBe('84,500 TMT');
    expect(formatValue(2.54, 'percent', 'en')).toBe('2.5%');
    expect(formatValue(1840, 'count', 'en')).toBe('1,840');
    expect(formatTick(1200, 'count', 'en')).toBe('1.2K');
    expect(formatTick(1200, 'tmt', 'en')).toBe('1.2K');
    expect(formatTick(2.5, 'percent', 'en')).toBe('2.5%');
  });
});
