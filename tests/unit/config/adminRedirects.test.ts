import { describe, expect, it } from 'vitest';

type Rule = {
  source: string;
  destination: string;
  permanent: boolean;
  has?: { type: string; key: string; value?: string }[];
};

const load = async (): Promise<Rule[]> => {
  const mod = await import('../../../next.config.mjs');
  return (await (
    mod.default as unknown as { redirects: () => Promise<Rule[]> }
  ).redirects()) as Rule[];
};

// First rule whose source matches (simple :param support) and whose `has` holds.
const resolve = (
  rules: Rule[],
  path: string,
  query: Record<string, string>,
) => {
  const rule = rules.find((r) => {
    const re = new RegExp(`^${r.source.replace(/:\w+/g, '([^/]+)')}$`);
    if (!re.test(path)) return false;
    return (r.has ?? []).every((h) => query[h.key] === h.value);
  });
  if (!rule) return null;
  const m = path.match(
    new RegExp(`^${rule.source.replace(/:\w+/g, '([^/]+)')}$`),
  );
  return {
    permanent: rule.permanent,
    to: rule.destination.replace(/:\w+/, m?.[1] ?? ''),
  };
};

describe('admin redirects', () => {
  const cases: [string, Record<string, string>, string][] = [
    ['/product/bulk-edit', { tab: 'prices' }, '/admin/prices/sheet'],
    ['/product/bulk-edit', {}, '/admin/bulk-edit'],
    ['/product/bulk-edit', { tab: 'other' }, '/admin/bulk-edit'],
    ['/orders/admin', {}, '/admin/orders'],
    ['/orders/admin/42', {}, '/admin/orders/42'],
    ['/product/overview', {}, '/admin/products/edit'],
    ['/user/category-hierarchy', {}, '/admin/categories'],
    ['/user/brand-order', {}, '/admin/brands'],
    ['/product/update-prices', {}, '/admin/prices/update'],
    ['/product/price-list', {}, '/admin/prices/sheet'],
    ['/admin/prices/bulk-upload', {}, '/admin/prices/sheet'],
    ['/admin/prices/list', {}, '/admin/prices/sheet'],
    ['/product/update-colors', {}, '/admin/colors'],
    ['/admin/prices/colors', {}, '/admin/colors'],
    ['/procurement', {}, '/admin/procurement'],
    ['/server-logs', {}, '/admin/server-logs'],
    ['/analytics', {}, '/admin/analytics'],
  ];

  it.each(cases)('%s %j -> %s (permanent)', async (path, query, to) => {
    expect(resolve(await load(), path, query)).toEqual({
      permanent: true,
      to,
    });
  });

  it.each([
    ['/admin/products', '/admin/products/edit'],
    ['/admin/prices', '/admin/prices/update'],
  ])('%s -> %s (temporary)', async (path, to) => {
    expect(resolve(await load(), path, {})).toEqual({
      permanent: false,
      to,
    });
  });

  it('puts the tab=prices rule before the plain bulk-edit rule', async () => {
    const rules = await load();
    const idx = (p: (r: Rule) => boolean) => rules.findIndex(p);
    expect(
      idx((r) => r.source === '/product/bulk-edit' && !!r.has),
    ).toBeLessThan(idx((r) => r.source === '/product/bulk-edit' && !r.has));
  });
});
