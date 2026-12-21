import {
  adminNav,
  isNavPathActive,
  visibleAdminNav,
} from '@/pages/components/admin/adminNav';
import ch from '@/i18n/ch.json';
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';
import tk from '@/i18n/tk.json';
import tr from '@/i18n/tr.json';
import { describe, expect, it } from 'vitest';

const hrefs = (superuser: boolean) =>
  visibleAdminNav(superuser).flatMap((g) => g.items.map((i) => i.href));

describe('adminNav', () => {
  it('has the Main and System groups in the agreed order', () => {
    expect(adminNav.map((g) => g.titleKey)).toEqual([
      undefined,
      'adminNavSystem',
    ]);
    expect(hrefs(true)).toEqual([
      '/admin',
      '/admin/orders',
      '/admin/chat',
      '/admin/products',
      '/admin/bulk-edit',
      '/admin/categories',
      '/admin/brands',
      '/admin/recommended',
      '/admin/banners',
      '/admin/prices',
      '/admin/analytics',
      '/admin/ai-apps',
      '/admin/activity',
      '/admin/procurement',
      '/admin/app-version',
      '/admin/push-retry-config',
      '/admin/server-logs',
    ]);
  });

  it('hides the whole System group (incl. Admin activity) from ADMIN', () => {
    const adminHrefs = hrefs(false);
    expect(adminHrefs).not.toContain('/admin/activity');
    expect(adminHrefs).not.toContain('/admin/server-logs');
    expect(adminHrefs).toContain('/admin/prices');
  });

  it('nests the four price tools under Prices', () => {
    const prices = adminNav[0].items.find((i) => i.href === '/admin/prices');
    expect(prices?.children?.map((c) => c.href)).toEqual([
      '/admin/prices/update',
      '/admin/prices/bulk-upload',
      '/admin/prices/list',
      '/admin/prices/colors',
    ]);
    expect(prices?.badge).toBe('prices');
  });

  it('matches a section by prefix, but Overview only exactly', () => {
    expect(isNavPathActive('/admin/prices', '/admin/prices/update')).toBe(true);
    expect(isNavPathActive('/admin/prices', '/admin/pricesx')).toBe(false);
    expect(isNavPathActive('/admin', '/admin/orders')).toBe(false);
    expect(isNavPathActive('/admin', '/admin')).toBe(true);
  });

  it('has every label in all five locales, and ch differs from tk', () => {
    const keys = [
      ...adminNav.flatMap((g) => [
        ...(g.titleKey ? [g.titleKey] : []),
        ...g.items.flatMap((i) => [
          i.labelKey,
          ...(i.children ?? []).map((c) => c.labelKey),
        ]),
      ]),
    ];
    [en, ru, tk, tr, ch].forEach((messages) => {
      keys.forEach((key) => {
        expect((messages as Record<string, string>)[key], key).toBeTruthy();
      });
    });
    ['adminNavPriceList', 'adminNavColors'].forEach((key) => {
      expect((ch as Record<string, string>)[key]).not.toBe(
        (tk as Record<string, string>)[key],
      );
      expect((ch as Record<string, string>)[key]).not.toMatch(/[А-Яа-я]/);
    });
  });
});
