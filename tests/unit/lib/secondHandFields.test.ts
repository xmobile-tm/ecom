import { describe, expect, it } from 'vitest';

import en from '@/i18n/en.json';
import {
  conditionHintKey,
  conditionKey,
  DEFECTS,
  defectKey,
  DETAIL_FIELDS,
  deviceKey,
  fieldKey,
  formatDetail,
  INCLUDED,
  includedKey,
  optionKey,
  parseSecondHandInput,
  REPAIRED,
  repairedKey,
  SECOND_HAND_CONDITIONS,
  SECOND_HAND_DEVICES,
  WATER_DAMAGE,
  waterKey,
} from '@/lib/secondHand/fields';

const baseXmobile = {
  brandId: 'brand-1',
  model: '  iPhone 15 Pro  ',
  color: '  Titanium  ',
  priceTmt: 18500,
  condition: 'EXCELLENT' as const,
  repaired: 'never' as const,
  waterDamage: 'none' as const,
  defects: ['screenScratches', 'screenScratches', 'dents'] as const,
  included: ['box', 'cable', 'box'] as const,
  note: '  Clean phone  ',
  warrantyDays: 30,
  accountRemoved: true,
  imei: null as string | null,
  seller: 'XMOBILE' as const,
  sellerName: null as string | null,
  sellerPhone: null as string | null,
  sellerCity: null as string | null,
  sellerAgreed: false,
};

const validPhone = {
  ...baseXmobile,
  device: 'PHONE' as const,
  details: {
    storageGb: 256,
    ramGb: 8,
    batteryHealth: 91,
    screen: 'original',
    battery: 'original',
    biometrics: 'works',
    cameras: 'works',
    sim: 'simEsim',
  },
};

const validTablet = {
  ...baseXmobile,
  device: 'TABLET' as const,
  model: 'iPad Air',
  details: {
    storageGb: 128,
    screen: 'original',
    battery: 'original',
    tabletNetwork: 'wifiSim',
    pen: true,
    keyboard: false,
  },
};

const validWatch = {
  ...baseXmobile,
  device: 'WATCH' as const,
  model: 'Apple Watch Series 9',
  details: {
    caseSizeMm: 45,
    watchNetwork: 'gpsCellular',
    batteryHealth: 96,
    screen: 'original',
    strap: 'original',
    watchCharger: true,
  },
};

const validConsole = {
  ...baseXmobile,
  device: 'CONSOLE' as const,
  model: 'PlayStation 5',
  details: {
    edition: 'disc',
    storageGb: 825,
    controllers: 0,
    stickDrift: 'none',
    discDrive: 'works',
    onlineBan: 'notBanned',
  },
};

describe('parseSecondHandInput happy paths', () => {
  it('accepts a valid PHONE and trims, deduplicates, and converts empty nullable text to null', () => {
    const res = parseSecondHandInput({
      ...validPhone,
      brandId: '   ',
      color: '',
      note: '   ',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.device).toBe('PHONE');
    expect(res.data.model).toBe('iPhone 15 Pro');
    expect(res.data.brandId).toBeNull();
    expect(res.data.color).toBeNull();
    expect(res.data.note).toBeNull();
    expect(res.data.defects).toEqual(['screenScratches', 'dents']);
    expect(res.data.included).toEqual(['box', 'cable']);
    expect(res.data.details).toEqual(validPhone.details);
  });

  it('accepts a valid TABLET and drops empty/null optional details', () => {
    const res = parseSecondHandInput({
      ...validTablet,
      details: {
        ...validTablet.details,
        ramGb: null,
        batteryHealth: '',
        biometrics: undefined,
      },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.details).toEqual(validTablet.details);
    expect('ramGb' in res.data.details).toBe(false);
    expect('batteryHealth' in res.data.details).toBe(false);
    expect('biometrics' in res.data.details).toBe(false);
  });

  it('accepts a valid WATCH', () => {
    const res = parseSecondHandInput(validWatch);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.device).toBe('WATCH');
    expect(res.data.details).toEqual(validWatch.details);
  });

  it('accepts a valid CONSOLE including 0 controllers', () => {
    const res = parseSecondHandInput(validConsole);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.device).toBe('CONSOLE');
    expect(res.data.details.controllers).toBe(0);
  });
});

describe('parseSecondHandInput details validation', () => {
  it('refuses an unknown detail key', () => {
    const res = parseSecondHandInput({
      ...validPhone,
      details: { ...validPhone.details, pen: true },
    });
    expect(res).toEqual({ ok: false, message: 'secondHandErrFields' });
  });

  it('refuses a missing required detail', () => {
    const { screen, ...withoutScreen } = validWatch.details;
    expect(screen).toBe('original');
    const res = parseSecondHandInput({
      ...validWatch,
      details: withoutScreen,
    });
    expect(res).toEqual({ ok: false, message: 'secondHandErrFields' });
  });

  it('refuses an int detail out of range or non-integer', () => {
    const tooHigh = parseSecondHandInput({
      ...validPhone,
      details: { ...validPhone.details, batteryHealth: 101 },
    });
    expect(tooHigh).toEqual({ ok: false, message: 'secondHandErrFields' });

    const tooLow = parseSecondHandInput({
      ...validWatch,
      details: { ...validWatch.details, caseSizeMm: 19 },
    });
    expect(tooLow).toEqual({ ok: false, message: 'secondHandErrFields' });

    const floatVal = parseSecondHandInput({
      ...validPhone,
      details: { ...validPhone.details, storageGb: 128.5 },
    });
    expect(floatVal).toEqual({ ok: false, message: 'secondHandErrFields' });
  });
});

describe('parseSecondHandInput IMEI handling', () => {
  it('rejects 14-digit IMEI on PHONE and accepts 15-digit IMEI with spaces/dashes', () => {
    const short = parseSecondHandInput({
      ...validPhone,
      imei: '12345678901234',
    });
    expect(short).toEqual({ ok: false, message: 'secondHandErrImei' });

    const spaced = parseSecondHandInput({
      ...validPhone,
      imei: '123 456-789 012 345',
    });
    expect(spaced.ok).toBe(true);
    if (!spaced.ok) return;
    expect(spaced.data.imei).toBe('123456789012345');
  });

  it('accepts 15-digit IMEI on TABLET and rejects 14-digit IMEI', () => {
    const bad = parseSecondHandInput({
      ...validTablet,
      imei: '12345678901234',
    });
    expect(bad).toEqual({ ok: false, message: 'secondHandErrImei' });

    const ok = parseSecondHandInput({
      ...validTablet,
      imei: '356789012345678',
    });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.data.imei).toBe('356789012345678');
  });

  it('drops IMEI for WATCH (even if not 15 digits)', () => {
    const res = parseSecondHandInput({
      ...validWatch,
      imei: '123456789012345',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.imei).toBeNull();

    const shortWatch = parseSecondHandInput({
      ...validWatch,
      imei: '1234',
    });
    expect(shortWatch.ok).toBe(true);
    if (!shortWatch.ok) return;
    expect(shortWatch.data.imei).toBeNull();
  });
});

describe('parseSecondHandInput account and seller rules', () => {
  it('rejects accountRemoved false', () => {
    const res = parseSecondHandInput({
      ...validPhone,
      accountRemoved: false,
    });
    expect(res).toEqual({ ok: false, message: 'secondHandErrAccount' });
  });

  it('validates PRIVATE seller fields, normalizes phone, and clears warrantyDays', () => {
    const noPhone = parseSecondHandInput({
      ...validPhone,
      seller: 'PRIVATE',
      sellerName: 'Merdan',
      sellerPhone: '',
      sellerCity: 'Ashgabat',
      sellerAgreed: true,
    });
    expect(noPhone).toEqual({ ok: false, message: 'secondHandErrSeller' });

    const badPhone = parseSecondHandInput({
      ...validPhone,
      seller: 'PRIVATE',
      sellerName: 'Merdan',
      sellerPhone: '12345',
      sellerCity: 'Ashgabat',
      sellerAgreed: true,
    });
    expect(badPhone).toEqual({ ok: false, message: 'secondHandErrSeller' });

    const noAgreement = parseSecondHandInput({
      ...validPhone,
      seller: 'PRIVATE',
      sellerName: 'Merdan',
      sellerPhone: '8 61 234567',
      sellerCity: 'Ashgabat',
      sellerAgreed: false,
    });
    expect(noAgreement).toEqual({ ok: false, message: 'secondHandErrAgreed' });

    const validPrivate = parseSecondHandInput({
      ...validPhone,
      seller: 'PRIVATE',
      sellerName: '  Merdan  ',
      sellerPhone: '8 61 234567',
      sellerCity: '  Turkmenabat  ',
      sellerAgreed: true,
      warrantyDays: 90,
    });
    expect(validPrivate.ok).toBe(true);
    if (!validPrivate.ok) return;
    expect(validPrivate.data.sellerName).toBe('Merdan');
    expect(validPrivate.data.sellerPhone).toBe('+99361234567');
    expect(validPrivate.data.sellerCity).toBe('Turkmenabat');
    expect(validPrivate.data.sellerAgreed).toBe(true);
    expect(validPrivate.data.warrantyDays).toBeNull();
  });

  it('clears seller fields and sellerAgreed for XMOBILE', () => {
    const res = parseSecondHandInput({
      ...validPhone,
      seller: 'XMOBILE',
      sellerName: 'Merdan',
      sellerPhone: '+99361234567',
      sellerCity: 'Ashgabat',
      sellerAgreed: true,
      warrantyDays: 60,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.sellerName).toBeNull();
    expect(res.data.sellerPhone).toBeNull();
    expect(res.data.sellerCity).toBeNull();
    expect(res.data.sellerAgreed).toBe(false);
    expect(res.data.warrantyDays).toBe(60);
  });

  it('applies error priority: Fields > Imei > Account > Seller > Agreed', () => {
    const allFail = parseSecondHandInput({
      ...validPhone,
      details: { ...validPhone.details, extra: 1 },
      imei: '123',
      accountRemoved: false,
      seller: 'PRIVATE',
      sellerName: '',
      sellerPhone: 'bad',
      sellerCity: '',
      sellerAgreed: false,
    });
    expect(allFail).toEqual({ ok: false, message: 'secondHandErrFields' });

    const imeiFirst = parseSecondHandInput({
      ...validPhone,
      imei: '123',
      accountRemoved: false,
      seller: 'PRIVATE',
      sellerName: '',
      sellerPhone: 'bad',
      sellerCity: '',
      sellerAgreed: false,
    });
    expect(imeiFirst).toEqual({ ok: false, message: 'secondHandErrImei' });

    const accountFirst = parseSecondHandInput({
      ...validPhone,
      accountRemoved: false,
      seller: 'PRIVATE',
      sellerName: '',
      sellerPhone: 'bad',
      sellerCity: '',
      sellerAgreed: false,
    });
    expect(accountFirst).toEqual({
      ok: false,
      message: 'secondHandErrAccount',
    });

    const sellerFirst = parseSecondHandInput({
      ...validPhone,
      seller: 'PRIVATE',
      sellerName: '',
      sellerPhone: 'bad',
      sellerCity: '',
      sellerAgreed: false,
    });
    expect(sellerFirst).toEqual({ ok: false, message: 'secondHandErrSeller' });
  });
  it('refuses an unknown top-level key', () => {
    const res = parseSecondHandInput({
      ...validPhone,
      unexpectedField: 'nope',
    });
    expect(res).toEqual({ ok: false, message: 'secondHandErrFields' });
  });
});

describe('formatDetail', () => {
  const t = (key: string) => `t:${key}`;
  const fieldOf = (device: keyof typeof DETAIL_FIELDS, key: string) => {
    const found = DETAIL_FIELDS[device].find((f) => f.key === key);
    if (!found) throw new Error(`Missing field ${device}.${key}`);
    return found;
  };

  it('formats int with units, bool, and choice', () => {
    expect(formatDetail(fieldOf('PHONE', 'storageGb'), 256, t)).toBe('256 GB');
    expect(formatDetail(fieldOf('PHONE', 'batteryHealth'), 85, t)).toBe('85%');
    expect(formatDetail(fieldOf('WATCH', 'caseSizeMm'), 45, t)).toBe('45 mm');
    expect(formatDetail(fieldOf('CONSOLE', 'controllers'), 2, t)).toBe('2');
    expect(formatDetail(fieldOf('TABLET', 'pen'), true, t)).toBe('t:yes');
    expect(formatDetail(fieldOf('TABLET', 'pen'), false, t)).toBe('t:no');
    expect(formatDetail(fieldOf('PHONE', 'screen'), 'original', t)).toBe(
      't:secondHandOpt_screen_original',
    );
  });
});

describe('i18n key helpers', () => {
  it('produces only keys present in src/i18n/en.json', () => {
    const enKeys = new Set(Object.keys(en));
    const produced: string[] = [];

    SECOND_HAND_DEVICES.forEach((d) => {
      produced.push(deviceKey(d));
      DETAIL_FIELDS[d].forEach((field) => {
        produced.push(fieldKey(field.key));
        if (field.kind === 'choice') {
          field.options.forEach((opt) => {
            produced.push(optionKey(field.key, opt));
          });
        }
      });
    });

    SECOND_HAND_CONDITIONS.forEach((c) => {
      produced.push(conditionKey(c));
      produced.push(conditionHintKey(c));
    });

    REPAIRED.forEach((v) => produced.push(repairedKey(v)));
    WATER_DAMAGE.forEach((v) => produced.push(waterKey(v)));
    DEFECTS.forEach((v) => produced.push(defectKey(v)));
    INCLUDED.forEach((v) => produced.push(includedKey(v)));

    const missing = produced.filter((key) => !enKeys.has(key));
    expect(missing).toEqual([]);
  });
});
