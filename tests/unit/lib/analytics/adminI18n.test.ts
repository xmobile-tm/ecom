import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import ch from '@/i18n/ch.json';
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';
import tk from '@/i18n/tk.json';
import tr from '@/i18n/tr.json';
import { LOAD_SITES, PAGE_TYPES } from '@/lib/analytics/loadTimes';
import {
  SERIES_LABEL_KEYS,
  WIDGET_HINT_KEYS,
  WIDGETS,
} from '@/lib/analytics/metrics/catalog';
import { BREAKDOWN_LABEL_KEYS } from '@/pages/admin/analytics/format';

const locales: Record<string, Record<string, string>> = {
  ru,
  en,
  tk,
  tr,
  ch,
};

/**
 * The arguments a message uses, each once: a plural repeats its placeholder
 * in every branch, and Russian has more branches than Turkmen.
 */
const placeholders = (text: string) =>
  [
    ...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1])),
  ].sort();

const dashboardDir = path.resolve(
  __dirname,
  '../../../../src/pages/admin/analytics',
);

/** Every analytics* key the dashboard source refers to literally. */
const usedKeys = (): string[] => {
  const keys = new Set<string>();
  fs.readdirSync(dashboardDir)
    .filter((name) => /\.tsx?$/.test(name))
    .forEach((name) => {
      const source = fs.readFileSync(path.join(dashboardDir, name), 'utf8');
      [...source.matchAll(/['"`](analytics[A-Z]\w*)['"`]/g)].forEach((m) =>
        keys.add(m[1]),
      );
    });
  return [...keys];
};

const requiredKeys = [
  ...WIDGETS.map((widget) => widget.labelKey),
  ...Object.values(SERIES_LABEL_KEYS),
  ...Object.values(WIDGET_HINT_KEYS),
  ...Object.values(BREAKDOWN_LABEL_KEYS).flatMap((map) => Object.values(map)),
  ...usedKeys(),
  // Reused from the old /analytics page.
  'analytics',
  'totalUserCount',
  'telekomBalance',
];

const analyticsKeys = Object.keys(en).filter((key) =>
  key.startsWith('analytics'),
);

describe('analytics dashboard translations', () => {
  it('finds the keys the dashboard uses', () => {
    expect(usedKeys().length).toBeGreaterThan(20);
  });

  it.each(Object.keys(locales))(
    '%s has every widget, series and dashboard key',
    (locale) => {
      const file = locales[locale];
      const missing = requiredKeys.filter(
        (key) => typeof file[key] !== 'string' || file[key].trim() === '',
      );
      expect(missing).toEqual([]);
    },
  );

  it.each(['ru', 'tk', 'tr', 'ch'])(
    '%s has the same analytics keys and placeholders as en',
    (locale) => {
      const file = locales[locale];
      expect(
        Object.keys(file)
          .filter((key) => key.startsWith('analytics'))
          .sort(),
      ).toEqual([...analyticsKeys].sort());
      analyticsKeys.forEach((key) => {
        expect(placeholders(file[key]), `${locale}.${key}`).toEqual(
          placeholders(en[key as keyof typeof en] as string),
        );
      });
    },
  );

  describe('page speed', () => {
    const speedWidgets = WIDGETS.filter((widget) => widget.unit === 'ms');
    const hintKeys = [
      ...new Set(speedWidgets.map((widget) => WIDGET_HINT_KEYS[widget.id]!)),
    ];
    const speedKeys = [
      ...new Set([
        ...speedWidgets.map((widget) => widget.labelKey),
        ...hintKeys,
        ...Object.values(BREAKDOWN_LABEL_KEYS.load_by_page),
        ...Object.values(BREAKDOWN_LABEL_KEYS.load_by_site),
        'analyticsPageSpeed',
        'analyticsPageSpeedNote',
        'analyticsTimingLoads',
        'analyticsTimingSlowest',
        'analyticsNoValue',
        'analyticsPartialPointsTimeNote',
      ]),
    ];

    it('names every page type and site', () => {
      expect(Object.keys(BREAKDOWN_LABEL_KEYS.load_by_page)).toEqual([
        ...PAGE_TYPES,
      ]);
      expect(Object.keys(BREAKDOWN_LABEL_KEYS.load_by_site)).toEqual([
        ...LOAD_SITES,
      ]);
    });

    it.each(Object.keys(locales))(
      '%s explains the 75% in every hint, without jargon',
      (locale) => {
        const file = locales[locale];
        expect(hintKeys.length).toBeGreaterThan(5);
        [...hintKeys, 'analyticsPageSpeedNote'].forEach((key) => {
          expect(file[key], `${locale}.${key}`).toMatch(/75%|%75/);
        });
        speedKeys.forEach((key) => {
          expect(file[key], `${locale}.${key}`).not.toMatch(
            /\b(TTFB|LCP|FCP|p75|percentile)\b/i,
          );
        });
        expect(file.analyticsLoadLcpHint).toContain('iPhone');
        expect(file.analyticsLoadBySiteHint).toContain('VPN');
      },
    );

    it.each(Object.keys(locales))(
      '%s gives each number and table its own name',
      (locale) => {
        // Cards are found by name: "Devices" and "Speed by device" must differ.
        const names = WIDGETS.map((widget) => locales[locale][widget.labelKey]);
        expect(new Set(names).size).toBe(names.length);
      },
    );

    it('has real Chärjew, not a copy of the standard Turkmen', () => {
      const file = locales.ch;
      // The same word in both.
      const shared = new Set(['analyticsPageCategory', 'analyticsPageChat']);
      expect(
        speedKeys.filter(
          (key) => !shared.has(key) && file[key] === tk[key as keyof typeof tk],
        ),
      ).toEqual([]);
      speedKeys.forEach((key) => {
        expect(file[key], key).not.toMatch(/[\u0400-\u04FF]/);
        // Standard Turkmen words that have a dialect form.
        expect(file[key], key).not.toMatch(
          /haryt|sargyt|sebet|sahypa|programma|salgy|enjam|maglumat|täze|köne(?!lt)|\bdäl\b/i,
        );
      });
    });
  });
});
