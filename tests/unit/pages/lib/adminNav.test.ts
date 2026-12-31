import {
  adminNav,
  isNavItemActive,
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
      'adminNavMain',
      'adminNavSystem',
    ]);
    expect(hrefs(true)).toEqual([
      '/admin',
      '/admin/orders',
      '/admin/approvals',
      '/admin/chat',
      '/admin/prices',
      '/admin/products',
      '/admin/categories',
      '/admin/brands',
      '/admin/colors',
      '/admin/recommended',
      '/admin/banners',
      '/admin/analytics',
      '/admin/activity',
      '/admin/ai-apps',
      '/admin/procurement',
      '/admin/app-version',
      '/admin/push-retry-config',
      '/admin/mascot',
      '/admin/server-logs',
    ]);
  });

  it('shows ADMIN only Connected AI apps and Max out of the System group', () => {
    const adminHrefs = hrefs(false);
    const system = visibleAdminNav(false)[1].items.map((i) => i.href);
    expect(system).toEqual(['/admin/ai-apps', '/admin/mascot']);
    expect(adminHrefs).toContain('/admin/prices');
  });

  it('calls the Approvals page My suggestions for a Helper, uncounted', () => {
    const entry = (superuser: boolean, helper: boolean) =>
      visibleAdminNav(superuser, helper)[0].items.find(
        (i) => i.href === '/admin/approvals',
      );
    [entry(true, false), entry(false, false)].forEach((item) => {
      expect(item?.labelKey).toBe('approvalsTitle');
      expect(item?.badge).toBe('approvals');
    });
    expect(entry(false, true)?.labelKey).toBe('mySuggestionsTitle');
    expect(entry(false, true)?.badge).toBeUndefined();
  });

  it('hides the price sheet from a Helper only', () => {
    const priceLinks = (superuser: boolean, helper: boolean) =>
      visibleAdminNav(superuser, helper)[0]
        .items.find((i) => i.href === '/admin/prices')
        ?.children?.map((c) => c.href);
    expect(priceLinks(false, false)).toContain('/admin/prices/sheet');
    expect(priceLinks(false, true)).toEqual(['/admin/prices/update']);
  });

  it('nests the two price tools under Prices', () => {
    const prices = adminNav[0].items.find((i) => i.href === '/admin/prices');
    expect(prices?.children?.map((c) => c.href)).toEqual([
      '/admin/prices/sheet',
      '/admin/prices/update',
    ]);
    expect(prices?.badge).toBe('prices');
  });

  it('gives Colors its own page, outside Prices and Brands', () => {
    const items = adminNav[0].items;
    const prices = items.find((i) => i.href === '/admin/prices')!;
    const brands = items.find((i) => i.href === '/admin/brands')!;
    expect(isNavItemActive(prices, '/admin/colors')).toBe(false);
    expect(isNavItemActive(brands, '/admin/colors')).toBe(false);
    expect(brands.children).toBeUndefined();
  });

  it('nests Edit, Hidden and Bulk edit under Products', () => {
    const products = adminNav[0].items.find(
      (i) => i.href === '/admin/products',
    );
    expect(products?.children?.map((c) => c.href)).toEqual([
      '/admin/products/edit',
      '/admin/products/hidden',
      '/admin/products/deleted',
      '/admin/bulk-edit',
    ]);
  });

  it('keeps Connected AI apps in the System group', () => {
    expect(adminNav[1].items.map((i) => i.href)).toContain('/admin/ai-apps');
    expect(adminNav[0].items.map((i) => i.href)).not.toContain(
      '/admin/ai-apps',
    );
  });

  it('treats a parent as active when a sub-page outside its prefix is open', () => {
    const products = adminNav[0].items.find(
      (i) => i.href === '/admin/products',
    );
    expect(isNavItemActive(products!, '/admin/bulk-edit')).toBe(true);
    expect(isNavItemActive(products!, '/admin/brands')).toBe(false);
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
          ...(i.helperLabelKey ? [i.helperLabelKey] : []),
          ...(i.children ?? []).map((c) => c.labelKey),
        ]),
      ]),
    ];
    [en, ru, tk, tr, ch].forEach((messages) => {
      keys.forEach((key) => {
        expect((messages as Record<string, string>)[key], key).toBeTruthy();
      });
    });
    [
      'adminNavPriceList',
      'adminNavColors',
      'adminNavMain',
      'adminNavEditProducts',
      'adminNavHiddenProducts',
    ].forEach((key) => {
      expect((ch as Record<string, string>)[key]).not.toBe(
        (tk as Record<string, string>)[key],
      );
      expect((ch as Record<string, string>)[key]).not.toMatch(/[А-Яа-я]/);
    });
  });
});
