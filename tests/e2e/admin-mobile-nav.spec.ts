import { test, expect, type Page } from '@playwright/test';

import { signInAs } from './helpers/auth';

/**
 * Admin panel navigation. On a phone there is no side menu and no back button:
 * the header has a button that opens the menu as a drawer, and a link back to
 * the store.
 */

const MOBILE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
};

const PAGES = [
  '/admin/analytics',
  '/admin/banners',
  '/admin/app-version',
  '/admin/push-retry-config',
  '/admin/recommended',
  '/admin/activity',
];

const menuButton = (page: Page) =>
  page.getByRole('button', { name: 'Открыть меню', exact: true });

const storeLink = (page: Page) =>
  page.getByRole('link', { name: 'В магазин', exact: true });

test.describe('Admin pages on a phone (390x844)', () => {
  test.use(MOBILE);

  test.beforeEach(async ({ context }) => {
    await signInAs(context, 'superuser');
    // Skip the one-second splash that covers the first page of a session.
    await context.addInitScript(() => {
      sessionStorage.setItem('hasShownSplash', 'true');
    });
  });

  PAGES.forEach((path) => {
    test(`${path} opens the menu and leads back to the store`, async ({
      page,
    }) => {
      await page.goto(path, { waitUntil: 'domcontentloaded' });

      // The button is server-rendered, so a first tap can land before React
      // has attached its handler. Skip the tap once the drawer is open, because
      // MUI sets aria-hidden on the rest of the page.
      const drawerNav = page.getByRole('presentation').getByRole('navigation');
      await expect(async () => {
        if (!(await drawerNav.isVisible())) {
          await menuButton(page).click({ timeout: 1000 });
        }
        await expect(drawerNav).toBeVisible({ timeout: 1000 });
      }).toPass();
      await page.keyboard.press('Escape');
      await expect(drawerNav).toBeHidden();

      await storeLink(page).click();
      await expect(page).toHaveURL((url) => url.pathname === '/');
    });
  });
});

test.describe('Admin pages on desktop', () => {
  test('show the side menu without a menu button', async ({
    page,
    context,
  }) => {
    await signInAs(context, 'superuser');
    await page.goto('/admin/analytics', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('navigation')).toBeVisible();
    await expect(storeLink(page)).toBeVisible();
    await expect(menuButton(page)).toHaveCount(0);
  });
});
