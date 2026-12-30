import {
  completeSettings,
  completeSwitch,
  SETTING_PAIRS,
  SETTING_ROWS,
  STARTING_SETTINGS,
} from '@/pages/lib/mascot/settings';
import {
  masterSwitchSchema,
  mascotSettingsSchema,
} from '@/pages/lib/mascot/settingsSchema';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const allAt = (end: 'min' | 'max') =>
  Object.fromEntries(SETTING_ROWS.map((row) => [row.key, row[end]]));

describe('the settings table', () => {
  it('has starting values inside their limits, and no key twice', () => {
    SETTING_ROWS.forEach(({ start, min, max }) => {
      expect(min).toBeLessThan(max);
      expect(start).toBeGreaterThanOrEqual(min);
      expect(start).toBeLessThanOrEqual(max);
    });
    expect(new Set(SETTING_ROWS.map(({ key }) => key)).size).toBe(
      SETTING_ROWS.length,
    );
  });

  it('accepts the starting values and both ends', () => {
    [STARTING_SETTINGS, allAt('min'), allAt('max')].forEach((values) => {
      expect(mascotSettingsSchema.safeParse(values).success).toBe(true);
      expect(completeSettings(values)).toEqual(values);
    });
  });

  it('stays free of imports, so Zod never gets into his download', () => {
    const code = readFileSync('src/pages/lib/mascot/settings.ts', 'utf8');
    expect(code).not.toMatch(/^import /m);
  });
});

describe('mascotSettingsSchema', () => {
  it.each(SETTING_ROWS)('refuses $key outside its limits', (row) => {
    [row.min - 0.01, row.max + 0.01, NaN, '5', undefined].forEach((value) => {
      const values = { ...STARTING_SETTINGS, [row.key]: value };
      expect(mascotSettingsSchema.safeParse(values).success).toBe(false);
    });
  });

  it.each(SETTING_PAIRS)('refuses %s above %s', (low, high) => {
    const row = (key: string) => SETTING_ROWS.find((r) => r.key === key);
    const values = {
      ...STARTING_SETTINGS,
      [low]: row(low).max,
      [high]: row(high).min,
    };
    const result = mascotSettingsSchema.safeParse(values);
    expect(result.error?.issues[0].path).toEqual([low]);
  });

  it('refuses unknown keys', () => {
    const values = { ...STARTING_SETTINGS, wings: 2 };
    expect(mascotSettingsSchema.safeParse(values).success).toBe(false);
  });
});

describe('completeSettings', () => {
  it.each([null, undefined, 'x', 5, [], {}])('starts afresh from %j', (v) => {
    expect(completeSettings(v)).toEqual(STARTING_SETTINGS);
  });

  it('keeps good values and replaces broken ones', () => {
    expect(
      completeSettings({
        gravity: 20,
        hop: '0.5',
        turnTime: -1,
        crouchTime: NaN,
        longestGap: null,
        wings: 2,
      }),
    ).toEqual({ ...STARTING_SETTINGS, gravity: 20 });
  });

  it('replaces both values of a pair that contradict each other', () => {
    const { restMin, restMax } = completeSettings({ restMin: 50, restMax: 5 });
    expect([restMin, restMax]).toEqual([
      STARTING_SETTINGS.restMin,
      STARTING_SETTINGS.restMax,
    ]);
    // Only one was saved, and it doesn't fit the other's starting value.
    expect(completeSettings({ restMin: 50 }).restMin).toBe(
      STARTING_SETTINGS.restMin,
    );
  });
});

describe('the master switch', () => {
  it('falls back to staff', () => {
    expect(completeSwitch('on')).toBe('on');
    expect(completeSwitch('off')).toBe('off');
    [undefined, null, true, 'ON'].forEach((value) =>
      expect(completeSwitch(value)).toBe('staff'),
    );
    expect(masterSwitchSchema.safeParse('everyone').success).toBe(false);
  });
});
