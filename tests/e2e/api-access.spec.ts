import { expect, test, type Page } from '@playwright/test';

import { E2E_CATALOG, E2E_VARIANT_PRODUCT } from './fixtures/catalog-slugs';
import { E2E_PROCUREMENT } from './fixtures/procurement';
import { signInAs } from './helpers/auth';

/**
 * What the API gives to whom, over real HTTP, and that the pages which relied
 * on the once-public price list and rates still work.
 */

/** The first visit to a page compiles it in `next dev`. */
test.describe.configure({ timeout: 180_000 });

const STAFF_ONLY = [
  '/api/prices',
  '/api/prices?searchKeyword=e2e',
  `/api/prices?categoryId=${E2E_CATALOG.subUuid}`,
  '/api/prices/rate',
  '/api/prices/rate?currency=TMT',
];

/** Paths of every price request the page sends, with the status it got. */
function trackPriceCalls(page: Page) {
  const calls: { path: string; status: number }[] = [];
  page.on('response', (res) => {
    const { pathname, search } = new URL(res.url());
    if (pathname.startsWith('/api/prices')) {
      calls.push({ path: `${pathname}${search}`, status: res.status() });
    }
  });
  return calls;
}

test.describe('price list and rates', () => {
  STAFF_ONLY.forEach((url) => {
    test(`${url} is staff only`, async ({ context }) => {
      const anonymous = await context.request.get(url);
      expect(anonymous.status()).toBe(401);
      expect(await anonymous.text()).not.toContain('priceInTmt');

      await signInAs(context, 'free');
      expect((await context.request.get(url)).status()).toBe(401);

      await signInAs(context, 'admin');
      const asAdmin = await context.request.get(url);
      expect(asAdmin.status()).toBe(200);
      expect((await asAdmin.json()).success).toBe(true);
    });
  });

  test('a locale prefix is no way around it', async ({ request }) => {
    const responses = await Promise.all(
      ['/en/api/prices', '/tk/api/prices/rate'].map((url) => request.get(url)),
    );
    expect(responses.map((res) => res.ok())).toEqual([false, false]);
  });
});

test.describe('storefront without the price list', () => {
  test('a visitor sees the price of a product and of its variant', async ({
    page,
  }) => {
    const calls = trackPriceCalls(page);
    await page.goto(`/product/${E2E_CATALOG.productSlug}`);
    await expect(page.getByText('99.99').first()).toBeVisible();

    await page.goto(`/product/${E2E_VARIANT_PRODUCT.slug}`);
    await page.getByText(E2E_VARIANT_PRODUCT.specText).first().click();
    await expect(page.getByText('149.99').first()).toBeVisible();

    // Only single prices, all answered.
    expect(calls.length).toBeGreaterThan(0);
    calls.forEach(({ path, status }) => {
      expect(path).toMatch(/^\/api\/prices\?id=/);
      expect(status, path).toBe(200);
    });
  });

  ['/', `/product-category/${E2E_CATALOG.subSlug}`, '/cart'].forEach((url) => {
    test(`${url} asks for neither the list nor the rates`, async ({ page }) => {
      const calls = trackPriceCalls(page);
      await page.goto(url, { waitUntil: 'networkidle' });
      expect(
        calls.filter(({ path }) => !path.startsWith('/api/prices?id=')),
      ).toEqual([]);
    });
  });
});

test.describe('admin tools that read prices and rates', () => {
  test('the product dialog offers the prices', async ({ page, context }) => {
    await signInAs(context, 'admin');
    const calls = trackPriceCalls(page);
    await page.goto(`/product/${E2E_CATALOG.productSlug}`);
    // An icon button without a name.
    await page.getByTestId('EditIcon').first().click();

    const dialog = page.getByRole('dialog');
    const basePrice = dialog.getByText(/e2e-list-price — 99\.99/);
    await expect(basePrice).toBeVisible();
    await basePrice.click();
    await expect(
      page.getByRole('option', { name: /e2e-variant-price — 149\.99/ }),
    ).toBeVisible();

    const lists = calls.filter(({ path }) => !path.includes('?id='));
    expect(lists.length).toBeGreaterThan(0);
    lists.forEach(({ path, status }) => expect(status, path).toBe(200));
  });

  test('procurement loads the exchange rates', async ({ page, context }) => {
    await signInAs(context, 'superuser');
    const rates = page.waitForResponse((res) =>
      res.url().endsWith('/api/prices/rate'),
    );
    await page.goto(`/admin/procurement?order=${E2E_PROCUREMENT.mainOrder.id}`);
    const res = await rates;
    expect(res.status()).toBe(200);
    expect((await res.json()).data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ currency: 'TMT', rate: 19.5 }),
      ]),
    );
  });
});

test.describe('media route', () => {
  // CATEGORY_IMAGES_DIR is public/icons (see global-setup.ts).
  test('serves an image from the folder', async ({ request }) => {
    const res = await request.get('/media/category/cart.png');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toBe('image/png');
  });

  [
    '/api/media/category/..%2Frobots.txt',
    '/api/media/category/..%2F..%2Fpackage.json',
    '/media/category/..%2F..%2Fpackage.json',
    '/en/api/media/category/..%2F..%2Fpackage.json',
    '/api/media/category/%2e%2e%2f%2e%2e%2fpackage.json',
  ].forEach((url) => {
    test(`does not serve ${url}`, async ({ request }) => {
      const res = await request.get(url);
      expect(res.status()).toBe(404);
      const body = await res.text();
      expect(body).not.toContain('User-agent');
      expect(body).not.toContain('"dependencies"');
    });
  });
});
