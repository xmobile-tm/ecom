import {
  test,
  expect,
  type Browser,
  type Locator,
  type Page,
} from '@playwright/test';

import { E2E_PASSWORD, E2E_USERS } from './fixtures/procurement';
import { signInAs } from './helpers/auth';
import {
  E2E_HELPER,
  removeE2eHelper,
  seedE2eHelper,
  withPrisma,
} from './seed-e2e-helper';

/**
 * The Helper role on a phone: a Helper's change waits until an Admin decides,
 * and the screens of the role fit 360 px in every language.
 */

const WIDTH = 360;
const PHONE = {
  viewport: { width: WIDTH, height: 780 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
};

const { product, deletedProduct, price } = E2E_HELPER;

const SENT = 'Отправлено на одобрение. Пока не опубликовано.';

/** One signed-in phone per person, so both can be followed side by side. */
async function phoneFor(
  browser: Browser,
  who: 'helper' | 'admin',
): Promise<Page> {
  const context = await browser.newContext(PHONE);
  await signInAs(context, who);
  await context.addInitScript(() => {
    sessionStorage.setItem('hasShownSplash', 'true');
  });
  return context.newPage();
}

const open = (page: Page, path: string) =>
  page.goto(path, { waitUntil: 'domcontentloaded' });

const card = (page: Page, text: string) =>
  page.getByRole('article').filter({ hasText: text });

const dialog = (page: Page) => page.getByRole('dialog');

const livePrice = () =>
  withPrisma(async (prisma) => {
    const row = await prisma.prices.findUniqueOrThrow({
      where: { id: price.id },
    });
    return Number(row.price);
  });

/** The product page's price, as a shopper reads it. */
async function expectShopPrice(page: Page, tmt: number) {
  await open(page, `/product/${product.slug}`);
  const text = String(tmt).replace(/(\d)(\d{3})$/, '$1\\s?$2');
  await expect(page.getByText(new RegExp(text)).first()).toBeVisible();
}

/** A Helper types a new dollar price into the price table and saves. */
async function suggestPrice(page: Page, dollars: number) {
  await open(page, '/admin/prices/update');
  const row = page.getByRole('row').filter({ hasText: price.name });
  // Editable cells in order: name, dollars, manat, display, sale.
  const cell = row.locator('[contenteditable]').nth(1);
  await expect(cell).toHaveText('100');
  // Rates load after the prices; until then a dollar edit is refused.
  await expect(
    page.getByRole('button', { name: 'Manat · 19.5' }),
  ).toBeVisible();
  await cell.fill(String(dollars));
  await cell.blur();
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(page.getByText(SENT)).toBeVisible();
  // The table is back on what the shop sells at.
  await expect(cell).toHaveText('100');
}

async function expectFitsPhone(page: Page, where: string) {
  const scrollWidth = await page.evaluate(
    () => document.documentElement.scrollWidth,
  );
  expect(scrollWidth, `sideways scroll: ${where}`).toBeLessThanOrEqual(WIDTH);
}

/** Every visible control inside `scope` is big enough and on the screen. */
async function expectTouchable(scope: Locator, where: string) {
  const controls = scope.locator(
    'button, a.MuiButton-root, a.MuiLink-root, [role="button"], [role="tab"], .MuiCheckbox-root',
  );
  const bad = await controls.evaluateAll((elements, width) => {
    const problems: string[] = [];
    let seen = 0;
    elements.forEach((element) => {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return;
      if (getComputedStyle(element).visibility === 'hidden') return;
      seen += 1;
      const label =
        element.getAttribute('aria-label') ||
        element.textContent?.trim() ||
        element.getAttribute('title') ||
        element.outerHTML.slice(0, 80);
      const size = `${Math.round(box.width)}x${Math.round(box.height)}`;
      if (box.height < 43.5 || box.width < 43.5) {
        problems.push(`small ${size}: ${label}`);
      }
      // Tabs may scroll inside their own strip.
      if (element.getAttribute('role') === 'tab') return;
      if (box.left < -0.5 || box.right > width + 0.5) {
        problems.push(`off screen: ${label}`);
      }
    });
    if (seen === 0) problems.push('no control found');
    return problems;
  }, WIDTH);
  expect(bad, where).toEqual([]);
}

/** No message is missing and no translation key is on the screen. */
function watchMissingWords(page: Page): string[] {
  const missing: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('MISSING_MESSAGE')) {
      missing.push(message.text().slice(0, 200));
    }
  });
  return missing;
}

async function expectNoRawKeys(page: Page, where: string) {
  const text = await page.locator('body').innerText();
  expect(
    text.match(
      /\b(approval|waiting|mySuggestions|helper|deleted|restore|moveProducts|confirmDelete)[A-Z][A-Za-z]+\b/g,
    ),
    `raw keys: ${where}`,
  ).toBeNull();
}

test.describe('Helper role on a 360 px phone', () => {
  // One story over one price, told in order.
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(seedE2eHelper);
  test.afterAll(removeE2eHelper);

  test('a price change waits, is approved, rejected and withdrawn', async ({
    browser,
  }) => {
    // Every page is compiled on its first visit by the dev server.
    test.setTimeout(300_000);
    const helper = await phoneFor(browser, 'helper');
    const admin = await phoneFor(browser, 'admin');

    await suggestPrice(helper, 110);
    expect(await livePrice()).toBe(100);
    await expectShopPrice(helper, 1950);

    // The Admin finds it from the Overview.
    await open(admin, '/admin');
    const box = admin.getByTestId('overview-approvals');
    await expect(box).toContainText('1');
    await expectFitsPhone(admin, 'overview');
    const menu = admin.getByRole('button', { name: 'Открыть меню' });
    const drawer = admin.getByRole('presentation').getByRole('navigation');
    await expect(async () => {
      await menu.click({ timeout: 1000 });
      await expect(drawer).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect(
      drawer.getByRole('link', { name: /Согласование/ }),
    ).toContainText('1');
    await admin.keyboard.press('Escape');
    await expect(drawer).toBeHidden();

    await box.click();
    const waiting = card(admin, price.name);
    await expect(waiting).toContainText('110');
    await waiting.getByRole('button', { name: 'Одобрить' }).click();
    await expect(admin.getByText('Одобрено.')).toBeVisible();
    expect(await livePrice()).toBe(110);
    // $110 at 19.5 is 2145 manat, shown rounded up.
    await expectShopPrice(admin, 2150);

    // Back to 100, so the next suggestion starts from the same figure.
    await withPrisma((prisma) =>
      prisma.prices.update({
        where: { id: price.id },
        data: { price: '100', priceInTmt: '1950', displayPriceTmt: '1950' },
      }),
    );

    await suggestPrice(helper, 105);
    await open(admin, '/admin/approvals');
    await card(admin, price.name)
      .getByRole('button', { name: 'Отклонить' })
      .click();
    await dialog(admin).getByLabel('Другая причина').fill('Слишком дорого');
    await dialog(admin).getByRole('button', { name: 'Отклонить' }).click();
    await expect(admin.getByText('Отклонено.')).toBeVisible();
    expect(await livePrice()).toBe(100);

    await open(helper, '/admin/approvals');
    await helper.getByRole('tab', { name: /История/ }).click();
    await expect(
      helper.getByText('Причина: Слишком дорого').first(),
    ).toBeVisible();

    await suggestPrice(helper, 108);
    await open(helper, '/admin/approvals');
    await card(helper, price.name)
      .getByRole('button', { name: 'Отозвать' })
      .click();
    await dialog(helper).getByRole('button', { name: 'Да, отозвать' }).click();
    await expect(helper.getByText('Отозвано.')).toBeVisible();
    // The card stays until the list is read again, and says what became of it.
    await expect(card(helper, price.name)).toContainText('Отозвано');
    await expect(card(helper, price.name).getByRole('button')).toHaveCount(0);
    expect(await livePrice()).toBe(100);

    await helper.context().close();
    await admin.context().close();
  });

  test('the new screens fit the phone in all five languages', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const helper = await phoneFor(browser, 'helper');
    const admin = await phoneFor(browser, 'admin');

    // Something waiting for each screen to show: a price and a restore.
    const signIn = await helper.request.post('/api/user/signin', {
      data: { email: E2E_USERS.helper.email, password: E2E_PASSWORD },
    });
    const { accessToken } = (await signIn.json()).data;
    const headers = { Authorization: `Bearer ${accessToken}` };
    const priceSent = await helper.request.put('/api/prices', {
      headers,
      data: {
        pricePairs: [
          {
            id: price.id,
            price: '111',
            priceInTmt: '2164.5',
            displayPriceTmt: '2170',
          },
        ],
      },
    });
    expect(priceSent.status(), await priceSent.text()).toBe(202);
    const restoreSent = await helper.request.post('/api/product/restore', {
      headers,
      data: { productId: deletedProduct.id },
    });
    expect(restoreSent.status(), await restoreSent.text()).toBe(202);

    const missing = [...[helper, admin].map(watchMissingWords)];
    const main = (page: Page) => page.locator('main');
    const check = async (page: Page, where: string) => {
      await expectFitsPhone(page, where);
      await expectNoRawKeys(page, where);
    };
    const closePanel = async (page: Page) => {
      await page.keyboard.press('Escape');
      await expect(dialog(page)).toBeHidden();
    };

    // eslint-disable-next-line no-restricted-syntax
    for (const locale of ['ru', 'en', 'tk', 'ch', 'tr']) {
      const at = (path: string) =>
        locale === 'ru' ? path : `/${locale}${path}`;

      // Admin: every card button, and the two panels.
      await open(admin, at('/admin/approvals'));
      await expect(card(admin, price.name)).toBeVisible();
      await check(admin, `${locale} approvals`);
      await expectTouchable(main(admin), `${locale} approvals`);
      await card(admin, price.name).getByRole('checkbox').check();
      const bar = admin.getByTestId('approval-selection-bar');
      await expect(bar).toBeVisible();
      await check(admin, `${locale} approvals, selected`);
      await expectTouchable(bar, `${locale} selection bar`);
      // Reject is the first button of the card.
      await card(admin, price.name).getByRole('button').first().click();
      await expect(dialog(admin)).toBeVisible();
      await check(admin, `${locale} reject panel`);
      await expectTouchable(dialog(admin), `${locale} reject panel`);
      await closePanel(admin);

      await open(admin, at('/admin/products/deleted'));
      const gone = admin
        .getByTestId('deleted-product')
        .filter({ hasText: deletedProduct.name });
      await expect(gone).toBeVisible();
      await check(admin, `${locale} deleted products`);
      await expectTouchable(main(admin), `${locale} deleted products`);
      await gone.getByRole('button').click();
      await expect(dialog(admin)).toBeVisible();
      await check(admin, `${locale} restore panel`);
      await expectTouchable(dialog(admin), `${locale} restore panel`);
      await closePanel(admin);

      // Admin product screen: rows, selection, delete panel, product form.
      await open(admin, at('/admin/products/edit'));
      const row = admin.getByRole('row').filter({ hasText: product.name });
      await expect(row).toBeVisible();
      await expect(main(admin).getByRole('alert').first()).toBeVisible();
      await check(admin, `${locale} admin products`);
      await expectTouchable(
        main(admin).getByRole('alert').first(),
        `${locale} admin products note`,
      );
      await expectTouchable(row.locator('td').last(), `${locale} row buttons`);
      await row.getByRole('checkbox').first().check();
      await check(admin, `${locale} admin products, selected`);
      await row.locator('td').last().getByRole('button').last().click();
      await expect(dialog(admin)).toBeVisible();
      await expectTouchable(dialog(admin), `${locale} delete panel`);
      await check(admin, `${locale} delete panel`);
      await closePanel(admin);
      await row.locator('td').last().getByRole('button').first().click();
      await expect(dialog(admin).locator('input').first()).toBeVisible();
      await check(admin, `${locale} product form`);
      await expectTouchable(dialog(admin), `${locale} product form`);

      await open(admin, at('/admin/prices/update'));
      await expect(main(admin).getByRole('alert').first()).toBeVisible();
      await check(admin, `${locale} admin prices`);

      // Helper: own list, withdraw panel, waiting notes, deleted products.
      await open(helper, at('/admin/approvals'));
      await expect(card(helper, price.name)).toBeVisible();
      await check(helper, `${locale} my suggestions`);
      await expectTouchable(main(helper), `${locale} my suggestions`);
      await card(helper, price.name).getByRole('button').first().click();
      await expect(dialog(helper)).toBeVisible();
      await check(helper, `${locale} withdraw panel`);
      await expectTouchable(dialog(helper), `${locale} withdraw panel`);
      await closePanel(helper);

      // eslint-disable-next-line no-restricted-syntax
      for (const path of ['/admin/prices/update', '/admin/products/edit']) {
        await open(helper, at(path));
        const note = main(helper)
          .getByRole('alert')
          .filter({ has: helper.getByRole('button') })
          .first();
        await expect(note).toBeVisible();
        await check(helper, `${locale} helper ${path}`);
        await expectTouchable(note, `${locale} waiting note on ${path}`);
      }

      await open(helper, at('/admin/products/deleted'));
      await expect(helper.getByTestId('deleted-product').first()).toBeVisible();
      await check(helper, `${locale} helper deleted products`);
    }

    expect(missing.flat()).toEqual([]);
    await helper.context().close();
    await admin.context().close();
  });
});
