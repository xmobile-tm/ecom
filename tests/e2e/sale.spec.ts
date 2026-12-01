import { test, expect, type Locator, type Page } from '@playwright/test';

import { E2E_SALE } from './fixtures/sale';
import { signInAs } from './helpers/auth';
import { removeE2eSale, seedE2eSale } from './seed-e2e-sale';

// The suite runs in `ru`.
const SALE_TITLE = 'Горячие предложения';
const VIEW_ALL = 'Смотреть все';
// processPrices' column order on Update Prices.
const SALE_COLUMN = 5;

const productCard = (scope: Page | Locator) =>
  scope.locator('.MuiCard-root', { hasText: E2E_SALE.productName });

async function expectSaleOn(card: Locator) {
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card.locator('del')).toHaveText(E2E_SALE.regularPrice);
  await expect(
    card.getByText(E2E_SALE.salePrice, { exact: true }),
  ).toBeVisible();
  await expect(card.getByText(`-${E2E_SALE.percent}%`)).toBeVisible();
}

test.describe('Products on sale', () => {
  test.beforeAll(seedE2eSale);
  test.afterAll(removeE2eSale);

  test('an admin sets a sale price and a shopper sees it on home and /sale', async ({
    page,
    browser,
  }) => {
    // Three pages, each compiled on first visit by the dev server.
    test.setTimeout(180_000);

    // The admin has a context of their own, so the shopper stays signed out.
    const adminContext = await browser.newContext();
    await signInAs(adminContext, 'superuser');
    const adminPage = await adminContext.newPage();
    await adminPage.goto('/product/update-prices', {
      waitUntil: 'domcontentloaded',
    });
    const row = adminPage
      .getByRole('row')
      .filter({ hasText: E2E_SALE.priceName });
    await row
      .getByRole('cell')
      .nth(SALE_COLUMN)
      .locator('[contenteditable]')
      .fill(E2E_SALE.salePrice, { timeout: 60_000 });
    // The percent under the cell shows the page has taken the typed value.
    await expect(row.getByText(`-${E2E_SALE.percent}%`)).toBeVisible();
    await adminPage
      .getByRole('button', { name: 'Сохранить', exact: true })
      .click();
    await expect(adminPage.getByText('Цены успешно обновлены!')).toBeVisible();
    await adminContext.close();

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    // Not getByRole: the notification prompt opens as a modal, which hides the
    // page behind it from the accessibility tree.
    const section = page.locator('section', {
      has: page.locator('h2', { hasText: SALE_TITLE }),
    });
    await expectSaleOn(productCard(section));

    // The one sale product fits on home, so there is nothing more to view.
    await expect(section.locator('a', { hasText: VIEW_ALL })).toHaveCount(0);

    await page.goto('/sale', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('h1', { hasText: SALE_TITLE })).toBeVisible();
    await expectSaleOn(productCard(page));
  });
});
