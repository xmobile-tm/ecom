/**
 * Every number that decides how Max moves and behaves, with its limits.
 *
 * Shared by Max himself, the API and the admin page. It must stay free of
 * imports: Max downloads this file, and Zod alone would eat most of his size
 * budget. The Zod check, for the API and the admin page, is in
 * `settingsSchema.ts` and is built from the same table.
 */

/** Who sees him: nobody, staff only, or everyone. */
export const MASTER_SWITCHES = ['off', 'staff', 'on'] as const;
export type MasterSwitch = (typeof MASTER_SWITCHES)[number];
export const STARTING_SWITCH: MasterSwitch = 'staff';

export type SettingGroup =
  | 'size'
  | 'jumping'
  | 'walking'
  | 'behaviour'
  | 'touch'
  | 'where';

/**
 * `heights` are multiples of his own height, so phones and desktops feel the
 * same. `share` is a part of a distance (0.1 = 10%). `weight` is relative: a
 * choice with weight 40 happens twice as often as one with 20.
 */
export type SettingUnit =
  | 'px'
  | 'heights'
  | 'heightsPerSecond'
  | 'heightsPerSecond2'
  | 'share'
  | 'seconds'
  | 'stepsPerSecond'
  | 'weight'
  | 'gigabytes';

export interface SettingRow {
  key: string;
  group: SettingGroup;
  unit: SettingUnit;
  start: number;
  min: number;
  max: number;
}

/** In the order the admin page shows them. */
export const SETTING_ROWS = [
  {
    key: 'heightPhone',
    group: 'size',
    unit: 'px',
    start: 80,
    min: 50,
    max: 140,
  },
  {
    key: 'heightDesktop',
    group: 'size',
    unit: 'px',
    start: 110,
    min: 60,
    max: 200,
  },

  {
    key: 'gravity',
    group: 'jumping',
    unit: 'heightsPerSecond2',
    start: 20,
    min: 6,
    max: 40,
  },
  {
    key: 'hop',
    group: 'jumping',
    unit: 'heights',
    start: 0.32,
    min: 0.1,
    max: 1,
  },
  {
    key: 'highHop',
    group: 'jumping',
    unit: 'heights',
    start: 0.65,
    min: 0.2,
    max: 1.5,
  },
  // Extra hop height for each bit of distance.
  {
    key: 'hopPerDistance',
    group: 'jumping',
    unit: 'share',
    start: 0.1,
    min: 0,
    max: 0.3,
  },
  {
    key: 'longestGap',
    group: 'jumping',
    unit: 'heights',
    start: 3.4,
    min: 1,
    max: 6,
  },
  // Must clear one row of product cards. Measured: 220-251px on a phone (2.8-3.1
  // heights) and 277-340px on a desktop (2.5-3.1), the most with a sale price.
  {
    key: 'highestJump',
    group: 'jumping',
    unit: 'heights',
    start: 3.5,
    min: 1,
    max: 6,
  },
  {
    key: 'crouchTime',
    group: 'jumping',
    unit: 'seconds',
    start: 0.12,
    min: 0.05,
    max: 1,
  },
  {
    key: 'pushTime',
    group: 'jumping',
    unit: 'seconds',
    start: 0.05,
    min: 0.02,
    max: 0.3,
  },
  {
    key: 'landTimeMin',
    group: 'jumping',
    unit: 'seconds',
    start: 0.1,
    min: 0.05,
    max: 1,
  },
  {
    key: 'landTimeMax',
    group: 'jumping',
    unit: 'seconds',
    start: 0.24,
    min: 0.1,
    max: 2,
  },

  {
    key: 'walkPace',
    group: 'walking',
    unit: 'stepsPerSecond',
    start: 2.6,
    min: 1,
    max: 4,
  },
  {
    key: 'runPace',
    group: 'walking',
    unit: 'stepsPerSecond',
    start: 4.2,
    min: 1.5,
    max: 6,
  },
  {
    key: 'runFrom',
    group: 'walking',
    unit: 'heights',
    start: 2,
    min: 1,
    max: 10,
  },
  {
    key: 'turnTime',
    group: 'walking',
    unit: 'seconds',
    start: 0.2,
    min: 0.1,
    max: 1,
  },
  // From standing to full walking speed, and back.
  {
    key: 'startTime',
    group: 'walking',
    unit: 'seconds',
    start: 0.15,
    min: 0.05,
    max: 1,
  },
  {
    key: 'stopTime',
    group: 'walking',
    unit: 'seconds',
    start: 0.14,
    min: 0.05,
    max: 1,
  },

  {
    key: 'restMin',
    group: 'behaviour',
    unit: 'seconds',
    start: 0.1,
    min: 0.1,
    max: 60,
  },
  {
    key: 'restMax',
    group: 'behaviour',
    unit: 'seconds',
    start: 0.4,
    min: 0.2,
    max: 120,
  },
  // After standing up, and before he drops in from the top.
  {
    key: 'shortRest',
    group: 'behaviour',
    unit: 'seconds',
    start: 0.15,
    min: 0.1,
    max: 3,
  },
  {
    key: 'sitWeight',
    group: 'behaviour',
    unit: 'weight',
    start: 0,
    min: 0,
    max: 100,
  },
  {
    key: 'strollWeight',
    group: 'behaviour',
    unit: 'weight',
    start: 25,
    min: 0,
    max: 100,
  },
  {
    key: 'jumpWeight',
    group: 'behaviour',
    unit: 'weight',
    start: 35,
    min: 0,
    max: 100,
  },
  {
    key: 'runWeight',
    group: 'behaviour',
    unit: 'weight',
    start: 40,
    min: 0,
    max: 100,
  },
  {
    key: 'scrollWait',
    group: 'behaviour',
    unit: 'seconds',
    start: 0.15,
    min: 0.05,
    max: 2,
  },
  {
    key: 'sleepAfter',
    group: 'behaviour',
    unit: 'seconds',
    start: 120,
    min: 5,
    max: 300,
  },

  { key: 'dragFrom', group: 'touch', unit: 'px', start: 6, min: 3, max: 30 },
  {
    key: 'longPress',
    group: 'touch',
    unit: 'seconds',
    start: 0.6,
    min: 0.3,
    max: 2,
  },
  // How long the "x" stays after the finger has let go.
  {
    key: 'hideTime',
    group: 'touch',
    unit: 'seconds',
    start: 5,
    min: 2,
    max: 30,
  },
  {
    key: 'throwSpeed',
    group: 'touch',
    unit: 'heightsPerSecond',
    start: 20,
    min: 5,
    max: 60,
  },

  // Browsers never report more than 8 on most phones, so a higher limit would
  // hide him from everyone.
  {
    key: 'minMemory',
    group: 'where',
    unit: 'gigabytes',
    start: 4,
    min: 1,
    max: 8,
  },
] as const satisfies readonly SettingRow[];

export type SettingKey = (typeof SETTING_ROWS)[number]['key'];
export type MascotSettings = Record<SettingKey, number>;

/** The first of each pair may not be above the second. */
export const SETTING_PAIRS: readonly (readonly [SettingKey, SettingKey])[] = [
  ['hop', 'highHop'],
  ['landTimeMin', 'landTimeMax'],
  ['walkPace', 'runPace'],
  ['restMin', 'restMax'],
];

const collect = (value: (row: (typeof SETTING_ROWS)[number]) => number) =>
  Object.fromEntries(
    SETTING_ROWS.map((row) => [row.key, value(row)]),
  ) as MascotSettings;

export const STARTING_SETTINGS: Readonly<MascotSettings> = Object.freeze(
  collect((row) => row.start),
);

/**
 * Turns whatever was saved into settings that are safe to use: a missing,
 * broken or out-of-range value becomes its starting value, and so do both
 * values of a pair that contradict each other. Unknown keys are dropped.
 */
export function completeSettings(saved: unknown): MascotSettings {
  const from = (
    saved != null && typeof saved === 'object' ? saved : {}
  ) as Record<string, unknown>;
  const settings = collect(({ key, start, min, max }) => {
    const value = Object.prototype.hasOwnProperty.call(from, key)
      ? from[key]
      : undefined;
    return typeof value === 'number' && value >= min && value <= max
      ? value
      : start;
  });
  SETTING_PAIRS.forEach(([low, high]) => {
    if (settings[low] > settings[high]) {
      settings[low] = STARTING_SETTINGS[low];
      settings[high] = STARTING_SETTINGS[high];
    }
  });
  return settings;
}

/** A saved master switch, or the starting one if it is missing or broken. */
export function completeSwitch(saved: unknown): MasterSwitch {
  return MASTER_SWITCHES.find((value) => value === saved) ?? STARTING_SWITCH;
}
