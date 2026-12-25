import { expect, test, type Page } from '@playwright/test';

import { rollupDay } from '../../src/lib/analytics/rollup';
import { localDay } from '../../src/lib/analytics/time';

import { E2E_CATALOG } from './fixtures/catalog-slugs';
import { signInAs } from './helpers/auth';
import {
  hidePage,
  routerPush,
  watchBeacons,
  type WireEvent,
} from './helpers/beacons';

// The first visit to each page compiles it in `next dev`.
test.describe.configure({ timeout: 180_000 });

type Beacons = Awaited<ReturnType<typeof watchBeacons>>;

const PRODUCT_PATH = `/product/${E2E_CATALOG.productSlug}`;

async function sent(beacons: Beacons, name: string): Promise<WireEvent[]> {
  return (await beacons.payloads())
    .flatMap((payload) => payload.events)
    .filter((event) => event.name === name);
}

/** The first paint of a full load has been recorded and reported. */
async function painted(page: Page) {
  // The router exists once the app has started, which is when the tracker is
  // listening too.
  await page.waitForFunction(
    () =>
      (window as any).next?.router != null &&
      performance.getEntriesByName('first-contentful-paint').length > 0,
    undefined,
    { timeout: 60_000 },
  );
  // web-vitals hears of the paint one task later.
  await page.waitForTimeout(500);
}

async function productPainted(page: Page) {
  await expect(
    page.getByText(E2E_CATALOG.productName, { exact: false }).first(),
  ).toBeVisible({ timeout: 60_000 });
  await painted(page);
}

test.describe('Page load analytics', () => {
  test('sends one page_load with the times the browser measured', async ({
    page,
  }) => {
    const beacons = await watchBeacons(page);
    await page.goto(PRODUCT_PATH, { waitUntil: 'load' });
    await productPainted(page);
    const measured = await page.evaluate(() => ({
      fcp: performance.getEntriesByName('first-contentful-paint')[0].startTime,
      ttfb: (
        performance.getEntriesByType(
          'navigation',
        )[0] as PerformanceNavigationTiming
      ).responseStart,
    }));

    await hidePage(page);
    await expect
      .poll(async () => (await sent(beacons, 'page_load')).length)
      .toBe(1);
    const [{ props }] = await sent(beacons, 'page_load');
    expect(props).toMatchObject({
      page: 'product',
      site: 'main',
      device: 'desktop',
    });
    expect(Math.abs(Number(props.fcp) - measured.fcp)).toBeLessThanOrEqual(1);
    expect(Math.abs(Number(props.ttfb) - measured.ttfb)).toBeLessThanOrEqual(1);
    expect(Number(props.lcp)).toBeGreaterThanOrEqual(Number(props.fcp));
    expect(props).not.toHaveProperty('appStart');

    // Hiding the page again doesn't send the load twice.
    await hidePage(page);
    await page.waitForTimeout(500);
    expect(await sent(beacons, 'page_load')).toHaveLength(1);
  });

  test('times in-app navigations on the page view, not as a load', async ({
    page,
  }) => {
    const beacons = await watchBeacons(page);
    await page.goto('/', { waitUntil: 'load' });
    await painted(page);
    await routerPush(page, PRODUCT_PATH);
    await productPainted(page);
    await hidePage(page);

    await expect
      .poll(async () => (await sent(beacons, 'page_view')).length)
      .toBe(2);
    const [first, second] = await sent(beacons, 'page_view');
    expect(first.props).not.toHaveProperty('navMs');
    expect(second.props).toMatchObject({
      path: PRODUCT_PATH,
      page: 'product',
      site: 'main',
    });
    expect(Number(second.props.navMs)).toBeGreaterThan(0);

    const loads = await sent(beacons, 'page_load');
    expect(loads).toHaveLength(1);
    expect(loads[0].props.page).toBe('home');
  });

  test('adds the app start once per launch', async ({ browser }) => {
    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Linux; Android 13; SM-A515F; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36',
      locale: 'ru',
      timezoneId: 'Asia/Ashgabat',
    });
    // What the app injects: its process started 2 s before this script. The
    // same value on every load, as the app would repeat it.
    await context.addInitScript((startedAt) => {
      const w = window as any;
      w.ReactNativeWebView = { postMessage: (): void => undefined };
      // eslint-disable-next-line no-underscore-dangle
      w.__XMOBILE_APP_STARTED_AT__ = startedAt;
    }, Date.now() - 2_000);
    try {
      const page = await context.newPage();
      const beacons = await watchBeacons(page);
      await page.goto(PRODUCT_PATH, { waitUntil: 'load' });
      await productPainted(page);
      await hidePage(page);
      await expect
        .poll(async () => (await sent(beacons, 'page_load')).length)
        .toBe(1);
      const [{ props }] = await sent(beacons, 'page_load');
      expect(Number(props.appStart)).toBeGreaterThan(
        2_000 + Number(props.fcp) - 1,
      );

      // A second full load in the same launch is a load, not an app start.
      await page.goto(`/product-category/${E2E_CATALOG.subSlug}`, {
        waitUntil: 'load',
      });
      await productPainted(page);
      await hidePage(page);
      await expect
        .poll(async () => (await sent(beacons, 'page_load')).length)
        .toBe(1);
      const [second] = await sent(beacons, 'page_load');
      expect(second.props.page).toBe('category');
      expect(second.props).not.toHaveProperty('appStart');
    } finally {
      await context.close();
    }
  });

  test('stores the load and shows it to staff, whose own visits are not timed', async ({
    page,
    context,
    browser,
  }) => {
    const { PrismaClient } = await import('@prisma/client');
    const prisma = new PrismaClient({
      datasources: { db: { url: process.env.DATABASE_URL } },
    });
    const visitor = await browser.newContext({ locale: 'ru' });
    try {
      const shop = await visitor.newPage();
      await watchBeacons(shop);
      await shop.goto(PRODUCT_PATH, { waitUntil: 'load' });
      await productPainted(shop);
      await hidePage(shop);
      const vid = (await visitor.cookies()).find((c) => c.name === 'xa_vid');
      await expect
        .poll(
          async () =>
            prisma.analyticsEvent.count({
              where: { visitorId: vid!.value, name: 'page_load' },
            }),
          { timeout: 30_000 },
        )
        .toBe(1);
      const row = await prisma.analyticsEvent.findFirstOrThrow({
        where: { visitorId: vid!.value, name: 'page_load' },
      });
      expect(row.props).toMatchObject({ page: 'product', site: 'main' });

      // The batch runner isn't running here: roll the day up by hand.
      await rollupDay(localDay(new Date()));

      await signInAs(context, 'admin');
      const beacons = await watchBeacons(page);
      await page.goto('/admin/analytics', { waitUntil: 'load' });
      const byPage = page.getByTestId('widget-load_by_page');
      await expect(byPage).toBeVisible({ timeout: 120_000 });
      const productRow = byPage
        .getByTestId('timing-row')
        .filter({ hasText: 'Товар' });
      await expect(productRow.getByTestId('timing-fcp')).toContainText(/\d с/);
      await expect(page.getByTestId('widget-load_times')).toBeVisible();
      await expect(page.getByTestId('widget-load_by_site')).toBeVisible();

      await page.goto(PRODUCT_PATH, { waitUntil: 'load' });
      await productPainted(page);
      await hidePage(page);
      await page.waitForTimeout(500);
      expect(await sent(beacons, 'page_load')).toEqual([]);
    } finally {
      await visitor.close();
      await prisma.$disconnect();
    }
  });
});
