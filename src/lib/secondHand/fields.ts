import { z } from 'zod';
import { normalizePhone } from '@/pages/lib/phone';
import type { SecondHandDetails, SecondHandInput } from './types';

export const SECOND_HAND_DEVICES = [
  'PHONE',
  'TABLET',
  'WATCH',
  'CONSOLE',
] as const;
export type Device = (typeof SECOND_HAND_DEVICES)[number];

export const SECOND_HAND_CONDITIONS = [
  'LIKE_NEW',
  'EXCELLENT',
  'GOOD',
  'FAIR',
] as const;
export type Condition = (typeof SECOND_HAND_CONDITIONS)[number];

export const SECOND_HAND_SELLERS = ['XMOBILE', 'PRIVATE'] as const;
export type Seller = (typeof SECOND_HAND_SELLERS)[number];

export const SECOND_HAND_STATUSES = [
  'WAITING',
  'ACTIVE',
  'SOLD',
  'REJECTED',
] as const;
export type Status = (typeof SECOND_HAND_STATUSES)[number];

export const REPAIRED = ['never', 'repaired', 'unknown'] as const;
export type Repaired = (typeof REPAIRED)[number];

export const WATER_DAMAGE = ['none', 'had', 'unknown'] as const;
export type WaterDamage = (typeof WATER_DAMAGE)[number];

export const DEFECTS = [
  'screenScratches',
  'bodyScratches',
  'cracks',
  'dents',
  'deadPixels',
  'buttons',
  'speaker',
  'charging',
] as const;
export type Defect = (typeof DEFECTS)[number];

export const INCLUDED = [
  'box',
  'charger',
  'cable',
  'case',
  'documents',
] as const;
export type Included = (typeof INCLUDED)[number];

export const MAX_IMAGES = 8;
export const PRIVATE_AD_DAYS = 30;
export const PAGE_SIZE = 24;

export type DetailField =
  | {
      key: string;
      kind: 'int';
      min: number;
      max: number;
      unit?: 'GB' | '%' | 'mm';
      required?: boolean;
    }
  | {
      key: string;
      kind: 'choice';
      options: readonly string[];
      required?: boolean;
    }
  | { key: string; kind: 'bool' };

const STORAGE_GB_REQ: DetailField = {
  key: 'storageGb',
  kind: 'int',
  min: 1,
  max: 4096,
  unit: 'GB',
  required: true,
};
const RAM_GB: DetailField = {
  key: 'ramGb',
  kind: 'int',
  min: 1,
  max: 64,
  unit: 'GB',
};
const BATTERY_HEALTH: DetailField = {
  key: 'batteryHealth',
  kind: 'int',
  min: 1,
  max: 100,
  unit: '%',
};
const SCREEN_REQ: DetailField = {
  key: 'screen',
  kind: 'choice',
  options: ['original', 'replaced', 'unknown'],
  required: true,
};
const BATTERY_REQ: DetailField = {
  key: 'battery',
  kind: 'choice',
  options: ['original', 'replaced', 'unknown'],
  required: true,
};
const BIOMETRICS_OPTIONS = ['works', 'broken', 'none'] as const;
const CAMERAS_OPTIONS = ['works', 'partly', 'broken'] as const;

export const DETAIL_FIELDS: Record<Device, DetailField[]> = {
  PHONE: [
    STORAGE_GB_REQ,
    RAM_GB,
    BATTERY_HEALTH,
    SCREEN_REQ,
    BATTERY_REQ,
    {
      key: 'biometrics',
      kind: 'choice',
      options: BIOMETRICS_OPTIONS,
      required: true,
    },
    {
      key: 'cameras',
      kind: 'choice',
      options: CAMERAS_OPTIONS,
      required: true,
    },
    {
      key: 'sim',
      kind: 'choice',
      options: ['single', 'dual', 'esim', 'simEsim'],
    },
  ],
  TABLET: [
    STORAGE_GB_REQ,
    RAM_GB,
    BATTERY_HEALTH,
    SCREEN_REQ,
    BATTERY_REQ,
    {
      key: 'tabletNetwork',
      kind: 'choice',
      options: ['wifi', 'wifiSim'],
      required: true,
    },
    {
      key: 'biometrics',
      kind: 'choice',
      options: BIOMETRICS_OPTIONS,
    },
    {
      key: 'cameras',
      kind: 'choice',
      options: CAMERAS_OPTIONS,
    },
    { key: 'pen', kind: 'bool' },
    { key: 'keyboard', kind: 'bool' },
  ],
  WATCH: [
    { key: 'caseSizeMm', kind: 'int', min: 20, max: 60, unit: 'mm' },
    {
      key: 'watchNetwork',
      kind: 'choice',
      options: ['bluetooth', 'gps', 'gpsCellular'],
    },
    BATTERY_HEALTH,
    SCREEN_REQ,
    { key: 'strap', kind: 'choice', options: ['original', 'other', 'none'] },
    { key: 'watchCharger', kind: 'bool' },
  ],
  CONSOLE: [
    {
      key: 'edition',
      kind: 'choice',
      options: ['disc', 'digital'],
      required: true,
    },
    STORAGE_GB_REQ,
    { key: 'controllers', kind: 'int', min: 0, max: 8, required: true },
    { key: 'stickDrift', kind: 'choice', options: ['none', 'some'] },
    {
      key: 'discDrive',
      kind: 'choice',
      options: ['works', 'broken', 'none'],
    },
    {
      key: 'onlineBan',
      kind: 'choice',
      options: ['notBanned', 'banned'],
      required: true,
    },
  ],
};

export const deviceKey = (d: Device): string => `secondHandDevice_${d}`;
export const conditionKey = (c: Condition): string =>
  `secondHandCondition_${c}`;
export const conditionHintKey = (c: Condition): string =>
  `secondHandConditionHint_${c}`;
export const repairedKey = (v: string): string => `secondHandRepaired_${v}`;
export const waterKey = (v: string): string => `secondHandWater_${v}`;
export const defectKey = (v: string): string => `secondHandDefect_${v}`;
export const includedKey = (v: string): string => `secondHandIncluded_${v}`;
export const fieldKey = (k: string): string => `secondHandField_${k}`;
export const optionKey = (field: string, v: string): string =>
  `secondHandOpt_${field}_${v}`;

export function formatDetail(
  field: DetailField,
  value: string | number | boolean,
  t: (key: string) => string,
): string {
  if (field.kind === 'int') {
    if (field.unit === '%') return `${value}%`;
    if (field.unit) return `${value} ${field.unit}`;
    return String(value);
  }
  if (field.kind === 'bool') {
    return value ? t('yes') : t('no');
  }
  return t(optionKey(field.key, String(value)));
}

const nullableText = (max?: number) => {
  const base = max == null ? z.string().trim() : z.string().trim().max(max);
  return base
    .nullable()
    .optional()
    .transform((val) => (val == null || val === '' ? null : val));
};

const IMEI_DEVICES = new Set<Device>(['PHONE', 'TABLET']);

function cleanImei(raw: string): string {
  return raw.replace(/[\s-]/g, '');
}

function validateAndCleanDetails(
  device: Device,
  rawDetails: Record<string, unknown>,
): { ok: true; data: SecondHandDetails } | { ok: false } {
  const fields = DETAIL_FIELDS[device];
  const byKey = new Map<string, DetailField>(fields.map((f) => [f.key, f]));

  if (Object.keys(rawDetails).some((key) => !byKey.has(key))) {
    return { ok: false };
  }

  const cleaned: SecondHandDetails = {};
  let valid = true;

  fields.forEach((field) => {
    const val = Object.prototype.hasOwnProperty.call(rawDetails, field.key)
      ? rawDetails[field.key]
      : undefined;
    const isEmpty = val === undefined || val === null || val === '';

    if (isEmpty) {
      if (field.kind !== 'bool' && field.required) {
        valid = false;
      }
      return;
    }

    if (field.kind === 'int') {
      if (
        typeof val !== 'number' ||
        !Number.isInteger(val) ||
        val < field.min ||
        val > field.max
      ) {
        valid = false;
        return;
      }
      cleaned[field.key] = val;
      return;
    }

    if (field.kind === 'choice') {
      if (typeof val !== 'string' || !field.options.includes(val)) {
        valid = false;
        return;
      }
      cleaned[field.key] = val;
      return;
    }

    if (typeof val !== 'boolean') {
      valid = false;
      return;
    }
    cleaned[field.key] = val;
  });

  return valid ? { ok: true, data: cleaned } : { ok: false };
}

const ERROR_PRIORITY = [
  'secondHandErrFields',
  'secondHandErrImei',
  'secondHandErrAccount',
  'secondHandErrSeller',
  'secondHandErrAgreed',
] as const;

type SecondHandErrorKey = (typeof ERROR_PRIORITY)[number];

const KNOWN_ERRORS = new Set<string>(ERROR_PRIORITY);

export const secondHandInputSchema = z
  .object({
    device: z.enum(SECOND_HAND_DEVICES),
    brandId: nullableText(),
    model: z.string().trim().min(1).max(120),
    color: nullableText(60),
    priceTmt: z.number().int().min(1).max(1_000_000),
    condition: z.enum(SECOND_HAND_CONDITIONS),
    repaired: z.enum(REPAIRED),
    waterDamage: z.enum(WATER_DAMAGE),
    defects: z
      .array(z.enum(DEFECTS))
      .default([])
      .transform((arr) => Array.from(new Set(arr))),
    included: z
      .array(z.enum(INCLUDED))
      .default([])
      .transform((arr) => Array.from(new Set(arr))),
    note: nullableText(1000),
    details: z.record(z.string(), z.unknown()),
    warrantyDays: z
      .number()
      .int()
      .min(1)
      .max(730)
      .nullable()
      .optional()
      .transform((val) => val ?? null),
    accountRemoved: z.boolean(),
    imei: nullableText(),
    seller: z.enum(SECOND_HAND_SELLERS),
    sellerName: nullableText(80),
    sellerPhone: nullableText(),
    sellerCity: nullableText(80),
    sellerAgreed: z.boolean().default(false),
  })
  .strict()
  .superRefine((val, ctx) => {
    const detailsResult = validateAndCleanDetails(val.device, val.details);
    if (!detailsResult.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['details'],
        message: 'secondHandErrFields',
      });
    }

    if (IMEI_DEVICES.has(val.device) && val.imei !== null) {
      if (!/^\d{15}$/.test(cleanImei(val.imei))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['imei'],
          message: 'secondHandErrImei',
        });
      }
    }

    if (!val.accountRemoved) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['accountRemoved'],
        message: 'secondHandErrAccount',
      });
    }

    if (val.seller === 'PRIVATE') {
      const normalizedPhone = val.sellerPhone
        ? normalizePhone(val.sellerPhone)
        : null;
      if (!val.sellerName || !normalizedPhone || !val.sellerCity) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sellerPhone'],
          message: 'secondHandErrSeller',
        });
      }
      if (!val.sellerAgreed) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sellerAgreed'],
          message: 'secondHandErrAgreed',
        });
      }
    }
  })
  .transform((val): SecondHandInput => {
    const detailsResult = validateAndCleanDetails(val.device, val.details);
    const isPrivate = val.seller === 'PRIVATE';
    const normalizedPhone =
      isPrivate && val.sellerPhone ? normalizePhone(val.sellerPhone) : null;
    const imei =
      IMEI_DEVICES.has(val.device) && val.imei !== null
        ? cleanImei(val.imei)
        : null;

    return {
      device: val.device,
      brandId: val.brandId,
      model: val.model,
      color: val.color,
      priceTmt: val.priceTmt,
      condition: val.condition,
      repaired: val.repaired,
      waterDamage: val.waterDamage,
      defects: val.defects,
      included: val.included,
      note: val.note,
      details: detailsResult.ok ? detailsResult.data : {},
      warrantyDays: isPrivate ? null : val.warrantyDays,
      accountRemoved: val.accountRemoved,
      imei,
      seller: val.seller,
      sellerName: isPrivate ? val.sellerName : null,
      sellerPhone: isPrivate ? normalizedPhone : null,
      sellerCity: isPrivate ? val.sellerCity : null,
      sellerAgreed: isPrivate ? val.sellerAgreed : false,
    };
  });

export function parseSecondHandInput(
  raw: unknown,
): { ok: true; data: SecondHandInput } | { ok: false; message: string } {
  const parsed = secondHandInputSchema.safeParse(raw);
  if (parsed.success) {
    return { ok: true, data: parsed.data };
  }
  const codes = new Set<SecondHandErrorKey>(
    parsed.error.issues.map((issue) =>
      KNOWN_ERRORS.has(issue.message)
        ? (issue.message as SecondHandErrorKey)
        : 'secondHandErrFields',
    ),
  );
  const message =
    ERROR_PRIORITY.find((key) => codes.has(key)) ?? 'secondHandErrFields';
  return { ok: false, message };
}

export type { SecondHandInput };
