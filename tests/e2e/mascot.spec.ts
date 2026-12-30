import {
  expect,
  test,
  type CDPSession,
  type Locator,
  type Page,
} from '@playwright/test';

import { E2E_MASCOT } from './fixtures/mascot';
import { signInAs } from './helpers/auth';
import {
  fillAdminCart,
  removeE2eMascot,
  seedE2eMascot,
} from './seed-e2e-mascot';

/**
 * Max, the character that lives on the shop's pages. He does as he likes, so a
 * test first puts him where it needs him, with a finger, and tries again when
 * he walked off in the meantime.
 *
 * The tests share the admin's cart and the products, so they run one by one.
 */
test.describe.configure({ mode: 'default', timeout: 150_000 });

const PHONE = {
  viewport: { width: 393, height: 851 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
};
/** The first size with the cart button on the product cards. */
const TABLET = {
  viewport: { width: 900, height: 900 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 1,
};

const CATEGORY = `/product-category/${E2E_MASCOT.categorySlug}`;
/** His feet are this far below the finger he hangs from, in body heights. */
const HANG = 0.85;

interface Point {
  x: number;
  y: number;
}

const layer = (page: Page) => page.getByTestId('mascot');
/** Always over his body, down to what he stands or sits on. */
const body = (page: Page) => page.getByTestId('mascot-touch');
const hideButton = (page: Page) =>
  page.getByRole('button', { name: 'Скрыть Макса' });

const card = (page: Page, i: number) =>
  page
    .locator('.MuiCard-root[data-mascot-surface]')
    .filter({ has: page.locator(`a[href$="/${E2E_MASCOT.productSlug(i)}"]`) });

const boxOf = async (locator: Locator) => {
  const box = await locator.boundingBox({ timeout: 5000 });
  if (!box) throw new Error(`Not on the page: ${locator}`);
  return box;
};

const middleOf = async (locator: Locator): Promise<Point> => {
  const { x, y, width, height } = await boxOf(locator);
  return { x: x + width / 2, y: y + height / 2 };
};

/** Whether a finger at this place would touch the element. */
const isOnTop = (locator: Locator, point: Point) =>
  locator.evaluate(
    (element, { x, y }) =>
      element.contains(document.elementFromPoint(x, y)) &&
      getComputedStyle(element).visibility !== 'hidden',
    point,
  );

/** Where his feet are on the screen. */
async function feetOf(page: Page): Promise<Point> {
  const { x, y, width, height } = await boxOf(body(page));
  return { x: x + width / 2, y: y + height };
}

/** A finger on the glass. Real touches, so the browser scrolls and clicks. */
class Finger {
  private readonly page: Page;

  private readonly browser: CDPSession;

  private constructor(page: Page, browser: CDPSession) {
    this.page = page;
    this.browser = browser;
  }

  static async of(page: Page) {
    return new Finger(page, await page.context().newCDPSession(page));
  }

  private send(type: string, touchPoints: Point[]) {
    return this.browser.send('Input.dispatchTouchEvent', {
      type: type as 'touchStart',
      touchPoints,
    });
  }

  down = (point: Point) => this.send('touchStart', [point]);

  move = (point: Point) => this.send('touchMove', [point]);

  up = () => this.send('touchEnd', []);

  cancel = () => this.send('touchCancel', []);

  async glide(from: Point, to: Point, steps: number) {
    for (let i = 1; i <= steps; i += 1) {
      await this.move({
        x: from.x + ((to.x - from.x) * i) / steps,
        y: from.y + ((to.y - from.y) * i) / steps,
      });
    }
  }

  /** Moves up by this much, which scrolls the page. */
  async swipeUp(from: Point, distance: number) {
    const to = { x: from.x, y: from.y - distance };
    await this.down(from);
    await this.glide(from, to, 20);
    await this.up();
  }

  /**
   * Picks Max up and leaves him hanging still with his feet at `feet`. Returns
   * where the finger is. Tries again when he moved from under the finger.
   */
  async carry(feet: Point): Promise<Point> {
    const max = body(this.page);
    const { height } = await boxOf(max);
    const to = { x: feet.x, y: feet.y - HANG * height };
    await expect(async () => {
      const from = await middleOf(max);
      await this.down(from);
      await this.glide(from, to, 12);
      try {
        await expect
          .poll(
            async () => {
              const { x, y } = await feetOf(this.page);
              return Math.hypot(x - feet.x, y - feet.y);
            },
            { timeout: 3000 },
          )
          .toBeLessThan(2);
      } catch (error) {
        await this.cancel();
        throw error;
      }
    }).toPass({ timeout: 30_000 });
    return to;
  }
}

/** How far his feet are below the top of an element. */
async function feetBelow(page: Page, surface: Locator) {
  const [feet, { y }] = await Promise.all([feetOf(page), boxOf(surface)]);
  return feet.y - y;
}

/** On its edge, standing or sitting. */
async function expectOn(page: Page, surface: Locator) {
  expect(Math.abs(await feetBelow(page, surface))).toBeLessThan(2);
}

/**
 * Opens a page and waits for a part of it. Tries again, as the dev server may
 * answer with a page that stays blank while it is compiling other ones.
 */
async function open(page: Page, path: string, part: Locator) {
  await expect(async () => {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await expect(part).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout: 100_000 });
}

/** Opens a page as staff and waits until Max has come in from the top. */
async function openWithMax(page: Page, path: string) {
  await signInAs(page.context(), 'admin');
  await open(page, path, body(page));
  let last = NaN;
  await expect
    .poll(async () => {
      const before = last;
      last = (await feetOf(page)).y;
      return last === before;
    })
    .toBe(true);
}

/** Everything of his that the browser downloads: his code and his picture. */
function watchDownloads(page: Page) {
  const urls: string[] = [];
  page.on('request', (request) => {
    if (/MascotStage|\/mascot\//.test(request.url())) urls.push(request.url());
  });
  return urls;
}

/** The moment he would be loaded: the page is done and has nothing to do. */
async function waitUntilIdle(page: Page) {
  await page.waitForLoadState('load');
  await page.waitForLoadState('networkidle');
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestIdleCallback(() => requestIdleCallback(() => resolve()));
      }),
  );
}

/**
 * Puts Max in front of `button`, on `surface` below it, taps him away and
 * checks that the button is free at once.
 */
async function tapAwayFrom(page: Page, button: Locator, surface: Locator) {
  const finger = await Finger.of(page);
  await button.scrollIntoViewIfNeeded();
  await expect(async () => {
    const at = await middleOf(button);
    const { y: top } = await boxOf(surface);
    await finger.carry({ x: at.x, y: top - 10 });
    expect(await isOnTop(body(page), at)).toBe(true);
    await finger.up();
    await expect
      .poll(() => feetBelow(page, surface), { intervals: [20], timeout: 2000 })
      .toBeGreaterThan(-1);

    // He doesn't stay here by himself, but a finger on him makes him wait.
    await finger.down(at);
    try {
      expect(await isOnTop(body(page), at)).toBe(true);
      await expectOn(page, surface);
    } catch (error) {
      await finger.cancel();
      throw error;
    }
    await finger.up();
    expect(await isOnTop(button, at)).toBe(true);
  }).toPass({ timeout: 45_000 });
}

test.beforeAll(seedE2eMascot);
test.afterAll(removeE2eMascot);

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    // The one-second splash, and the welcome dialog that hides him.
    sessionStorage.setItem('hasShownSplash', 'true');
    localStorage.setItem(
      'notif_prompt_state',
      JSON.stringify({ welcomeSeen: true }),
    );
  });
});

test.describe('Max on a phone', () => {
  test.use(PHONE);

  test('rides on his card while a finger right beside him scrolls the page', async ({
    page,
  }) => {
    await openWithMax(page, CATEGORY);
    const finger = await Finger.of(page);
    // The end of the picture: only the picture is behind him there.
    const ledge = card(page, 3).locator('[data-mascot-surface]');

    await expect(async () => {
      await page.evaluate(() => window.scrollTo(0, 0));
      const { x, y, width } = await boxOf(ledge);
      await finger.carry({ x: x + width / 2, y: y - 10 });
      await finger.up();
      await expect
        .poll(() => feetBelow(page, ledge), { intervals: [20], timeout: 2000 })
        .toBeGreaterThan(-1);

      const max = await boxOf(body(page));
      await finger.swipeUp(
        { x: max.x + max.width + 3, y: max.y + max.height / 2 },
        200,
      );
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(150);
      expect((await boxOf(ledge)).y).toBeLessThan(y - 150);
      await expectOn(page, ledge);
    }).toPass({ timeout: 45_000 });
  });

  test('can be dragged and thrown, stays on the screen and lands', async ({
    page,
  }) => {
    await openWithMax(page, CATEGORY);
    const finger = await Finger.of(page);
    const { width, height } = PHONE.viewport;
    const hand = { x: width / 2, y: height / 2 };

    const from = await finger.carry(hand);
    // Out of the right side and the top, as fast as it goes.
    const watching = page.evaluate(
      () =>
        new Promise<{ left: number; right: number; top: number; feet: number }>(
          (resolve) => {
            const max = document.querySelector('[data-testid="mascot-touch"]');
            const seen = { left: 1e9, right: -1e9, top: 1e9, feet: 0 };
            let last = -1;
            let still = 0;
            const look = () => {
              const { left, right, top, bottom } = max.getBoundingClientRect();
              seen.left = Math.min(seen.left, left);
              seen.right = Math.max(seen.right, right);
              seen.top = Math.min(seen.top, top);
              still = bottom === last ? still + 1 : 0;
              last = bottom;
              seen.feet = bottom;
              // Ten frames at the same height: he came down on something.
              if (still < 10) requestAnimationFrame(look);
              else resolve(seen);
            };
            const start = max.getBoundingClientRect().left;
            const wait = () => {
              if (max.getBoundingClientRect().left > start + 60) look();
              else requestAnimationFrame(wait);
            };
            wait();
          },
        ),
    );
    await finger.glide(from, { x: width - 5, y: from.y - 150 }, 4);
    await finger.up();

    const seen = await watching;
    expect(seen.left).toBeGreaterThanOrEqual(-5);
    expect(seen.right).toBeLessThanOrEqual(width + 5);
    // His head may leave the screen, his feet may not.
    expect(seen.top).toBeGreaterThan(-80);

    // Whatever he came down on, and wherever he went since.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const max = document
            .querySelector('[data-testid="mascot-touch"]')
            .getBoundingClientRect();
          return [
            ...document.querySelectorAll('[data-mascot-surface]'),
            ...document.querySelectorAll('[data-mascot-floor]'),
          ].some((element) => {
            const { left, right, top } = element.getBoundingClientRect();
            const middle = (max.left + max.right) / 2;
            const below = max.bottom - top;
            return (
              middle > left && middle < right && below > -2 && below < 0.3 * 80
            );
          });
        }),
      )
      .toBe(true);
  });

  test('goes away with a tap, and the cart button behind him works', async ({
    page,
  }) => {
    await fillAdminCart([1, 2]);
    await openWithMax(page, '/cart');
    const rows = page.locator('.MuiCard-root[data-mascot-surface]');
    await expect(rows).toHaveCount(2);
    // He may stand on the first row, so he has to know about the button above.
    await expect(page.getByText('Очистить')).toHaveAttribute(
      'data-mascot-avoid',
    );
    const more = rows
      .first()
      .getByRole('button')
      .filter({ has: page.locator('.lucide-plus') });
    await expect(more).toBeVisible();

    await tapAwayFrom(page, more, rows.nth(1));

    const quantity = rows.first().locator('input[name="quantity"]');
    await expect(quantity).toHaveValue('1');
    const at = await middleOf(more);
    await page.touchscreen.tap(at.x, at.y);
    await expect(quantity).toHaveValue('2');
  });

  test('never covers the cart button of a product page', async ({ page }) => {
    await fillAdminCart([]);
    await openWithMax(page, `/product/${E2E_MASCOT.productSlug(1)}`);
    const button = page.getByRole('button', { name: 'Добавить в корзину' });
    const bar = page.locator('[data-mascot-floor]').filter({ has: button });
    const finger = await Finger.of(page);

    // Pulled down onto the button, he stops at the edge of its bar.
    const { y: edge } = await boxOf(bar);
    const at = await middleOf(button);
    const from = await finger.carry({ x: at.x, y: edge });
    await finger.glide(from, at, 12);
    expect((await feetOf(page)).y).toBeLessThan(edge + 2);
    expect(await isOnTop(button, at)).toBe(true);
    await finger.up();

    const added = page.waitForResponse(
      (res) =>
        res.url().endsWith('/api/cart') && res.request().method() === 'POST',
    );
    await page.touchscreen.tap(at.x, at.y);
    expect((await added).ok()).toBe(true);
    await page.goto('/cart', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(E2E_MASCOT.productName(1))).toBeVisible();
  });

  test('the "x" hides him for good', async ({ page }) => {
    await openWithMax(page, CATEGORY);
    const finger = await Finger.of(page);
    await expect(async () => {
      await finger.down(await middleOf(body(page)));
      try {
        await expect(hideButton(page)).toBeVisible({ timeout: 2000 });
      } finally {
        await finger.up();
      }
    }).toPass({ timeout: 45_000 });
    await hideButton(page).tap();
    await expect(layer(page)).toHaveCount(0);

    const downloads = watchDownloads(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitUntilIdle(page);
    await expect(layer(page)).toHaveCount(0);
    expect(downloads).toEqual([]);
  });

  test('goes on living when another page opens', async ({ page }) => {
    const downloads = watchDownloads(page);
    await openWithMax(page, CATEGORY);
    // Also proves that the guest's test looks for the right names.
    expect(downloads.some((url) => url.includes('MascotStage'))).toBe(true);
    expect(downloads.some((url) => url.includes('/mascot/'))).toBe(true);
    const before = downloads.length;
    const same = await layer(page).elementHandle();

    await page.evaluate(
      (path) => {
        (window as any).next.router.push(path);
      },
      `/product/${E2E_MASCOT.productSlug(1)}`,
    );
    await expect(
      page.getByRole('button', { name: 'Добавить в корзину' }),
    ).toBeVisible({ timeout: 60_000 });

    await expect(body(page)).toBeVisible();
    expect(await same.evaluate((element) => element.isConnected)).toBe(true);
    await expect(layer(page)).toHaveCount(1);
    expect(downloads).toHaveLength(before);
  });

  test('stays behind the search bar when he is pulled up to it', async ({
    page,
  }) => {
    await openWithMax(page, '/');
    const search = page.locator('[data-mascot-ceiling] input');
    const at = await middleOf(search);
    const finger = await Finger.of(page);
    await finger.carry({ x: at.x, y: at.y + 60 });
    const { y, height } = await boxOf(body(page));
    expect(y).toBeLessThan(at.y);
    expect(y + height).toBeGreaterThan(at.y);
    expect(await isOnTop(search, at)).toBe(true);
    await finger.up();
  });

  test('is gone on the "update required" screen of the app', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      (window as any).ReactNativeWebView = {
        postMessage: (): void => undefined,
      };
    });
    await page.route('**/api/app-version', (route) =>
      route.fulfill({
        json: { hardMinVersion: '99.0.0', softMinVersion: '99.0.0' },
      }),
    );
    await openWithMax(page, CATEGORY);
    await page.evaluate(() =>
      window.postMessage(
        JSON.stringify({ type: 'APP_VERSION', payload: '1.0.0' }),
        '*',
      ),
    );
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(layer(page)).toHaveCount(0);
  });

  test('a guest downloads nothing of him', async ({ page }) => {
    const downloads = watchDownloads(page);
    await open(page, CATEGORY, card(page, 1));
    await waitUntilIdle(page);
    await expect(layer(page)).toHaveCount(0);
    expect(downloads).toEqual([]);
  });
});

test.describe('Max on a tablet', () => {
  test.use(TABLET);

  test('goes away with a tap, and the cart button of a card works', async ({
    page,
  }) => {
    await fillAdminCart([]);
    await openWithMax(page, CATEGORY);
    const button = card(page, 1).getByRole('button', {
      name: 'Добавить в корзину',
    });
    await expect(button).toBeVisible();
    // The card right below the first one.
    const { x } = await boxOf(card(page, 1));
    let below = 2;
    while (Math.abs((await boxOf(card(page, below))).x - x) > 2) below += 1;

    await tapAwayFrom(page, button, card(page, below));

    const added = page.waitForResponse(
      (res) =>
        res.url().endsWith('/api/cart') && res.request().method() === 'POST',
    );
    const at = await middleOf(button);
    await page.touchscreen.tap(at.x, at.y);
    expect((await added).ok()).toBe(true);
    await page.goto('/cart', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(E2E_MASCOT.productName(1))).toBeVisible();
  });
});
