import { test, expect } from '@playwright/test';

import type { E2eUserKey } from './fixtures/procurement';
import { signInAs } from './helpers/auth';

/**
 * Every admin tool moved under /admin: each page must still load, and only the
 * right people may open it. Add new admin pages to these lists.
 */

/** Open to ADMIN and SUPERUSER. */
const STAFF_PAGES = [
  '/admin',
  '/admin/orders',
  '/admin/chat',
  '/admin/prices/update',
  '/admin/prices/bulk-upload',
  '/admin/prices/list',
  '/admin/products/edit',
  '/admin/products/hidden',
  '/admin/categories',
  '/admin/brands',
  '/admin/colors',
  '/admin/recommended',
  '/admin/banners',
  '/admin/analytics',
  '/admin/ai-apps',
  '/admin/mascot',
];

/** SUPERUSER only: bulk edit (it rewrites the catalog) and the System group. */
const SUPERUSER_PAGES = [
  '/admin/bulk-edit',
  '/admin/activity',
  '/admin/procurement',
  '/admin/app-version',
  '/admin/push-retry-config',
  '/admin/server-logs',
];

const ALL_PAGES = [...STAFF_PAGES, ...SUPERUSER_PAGES];

const VISITORS: { name: string; who?: E2eUserKey; allowed: string[] }[] = [
  { name: 'a signed-out visitor', allowed: [] as string[] },
  { name: 'a customer', who: 'free', allowed: [] as string[] },
  { name: 'an admin', who: 'admin', allowed: STAFF_PAGES },
  { name: 'a superuser', who: 'superuser', allowed: ALL_PAGES },
];

// The first visit to each page compiles it in `next dev`.
test.describe.configure({ timeout: 300_000 });

test.describe('who can open the admin pages', () => {
  VISITORS.forEach(({ name, who, allowed }) => {
    test(`${name} gets only what they are allowed to`, async ({ context }) => {
      if (who) await signInAs(context, who);
      const opened: string[] = [];
      // One at a time, so the dev server isn't compiling 20 pages at once.
      for (const path of ALL_PAGES) {
        // eslint-disable-next-line no-await-in-loop
        const res = await context.request.get(path, { maxRedirects: 0 });
        if (res.status() === 200) opened.push(path);
        else expect(res.status(), path).toBe(307);
      }
      expect(opened.sort()).toEqual([...allowed].sort());
    });
  });
});

test.describe('every admin page loads', () => {
  ALL_PAGES.forEach((path) => {
    test(path, async ({ page, context }) => {
      await signInAs(context, 'superuser');
      await context.addInitScript(() => {
        sessionStorage.setItem('hasShownSplash', 'true');
      });
      const problems: string[] = [];
      // A request sent before the session is restored gets a 401 and is sent
      // again, so only calls that never succeed count.
      const failed = new Map<string, number>();
      const succeeded = new Set<string>();
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('response', (res) => {
        const { pathname } = new URL(res.url());
        if (!pathname.startsWith('/api/')) return;
        if (res.status() >= 400) failed.set(pathname, res.status());
        else succeeded.add(pathname);
      });

      await page.goto(path, { waitUntil: 'networkidle' });

      await expect(page).toHaveURL((url) => url.pathname === path);
      await expect(
        page.getByRole('banner').getByRole('heading', { level: 1 }),
      ).toHaveText(/\S/);
      const main = page.getByRole('main');
      await expect(main.getByRole('progressbar')).toHaveCount(0);
      await expect(main).toHaveText(/\S/);
      failed.forEach((status, pathname) => {
        if (!succeeded.has(pathname)) problems.push(`${status} ${pathname}`);
      });
      expect(problems).toEqual([]);
    });
  });
});
