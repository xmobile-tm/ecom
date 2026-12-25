import { expect, test, type Locator, type Page } from '@playwright/test';

import { E2E_CATALOG } from './fixtures/catalog-slugs';
import { E2E_FEED } from './fixtures/feed';
import { removeE2eFeed, seedE2eFeed } from './seed-e2e-feed';

/**
 * The endless "You might also like" feed (issue #533).
 *
 * The feed's catalog is seeded once for the file, so its tests run one after
 * another (not in parallel workers that would each re-seed it), but a failure
 * doesn't skip the rest.
 */
test.describe.configure({ mode: 'default' });

// The suite runs in `ru`.
const FEED_TITLE = 'Вам может понравиться';
const END_OF_RESULTS = 'Это все подходящие товары';
const END_OF_FILTERED_RESULTS = 'Больше нет товаров по вашим фильтрам';
const SEEN_EVERYTHING = 'Вы посмотрели все товары';

const MOBILE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
};

// 1536 wide (a common laptop) lays the cards out in 6 columns, which a page
// of 20 doesn't fill evenly.
const COMPUTER = { viewport: { width: 1536, height: 864 } };

const feed = (page: Page) => page.getByTestId('endless-feed');

/** Keeps the welcome notification prompt (a modal) from covering the page. */
async function skipNotificationPrompt(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem(
      'notif_prompt_state',
      JSON.stringify({ welcomeSeen: true }),
    );
  });
}

/**
 * Scrolls to the bottom until `target` shows. The page lays itself out for a
 * phone only after it mounts, so a single early scroll can stop short.
 */
async function scrollUntilVisible(page: Page, target: Locator) {
  await expect
    .poll(
      async () => {
        await page.evaluate(() =>
          window.scrollTo(0, document.documentElement.scrollHeight),
        );
        return target.isVisible();
      },
      { timeout: 60_000 },
    )
    .toBe(true);
}

const slugOf = (href: string | null) =>
  href?.split('?')[0].split('/').pop() ?? '';

/** Product slugs the feed shows right now (far chunks are collapsed). */
async function feedSlugs(page: Page): Promise<string[]> {
  const hrefs = await feed(page)
    .locator('a[href*="/product/"]')
    .evaluateAll((links) => links.map((a) => a.getAttribute('href')));
  return [...new Set(hrefs.map(slugOf))];
}

/**
 * Scrolls to the bottom until the end card shows, collecting every product
 * the feed rendered on the way, in order.
 */
async function scrollFeedToEnd(page: Page): Promise<string[]> {
  const seen: string[] = [];
  const end = page.getByTestId('feed-end');
  for (let i = 0; i < 40 && !(await end.isVisible()); i += 1) {
    (await feedSlugs(page)).forEach((slug) => {
      if (!seen.includes(slug)) seen.push(slug);
    });
    await page.mouse.wheel(0, 2500);
    await page.evaluate(() =>
      window.scrollTo(0, document.documentElement.scrollHeight),
    );
    await page.waitForTimeout(400);
  }
  (await feedSlugs(page)).forEach((slug) => {
    if (!seen.includes(slug)) seen.push(slug);
  });
  await expect(end).toBeVisible();
  await expect(end).toContainText(SEEN_EVERYTHING);
  return seen;
}

const alphaSlugs = Array.from({ length: E2E_FEED.alphaCount }, (_, i) =>
  E2E_FEED.alphaProductSlug(i + 1),
);
const betaSlugs = Array.from({ length: E2E_FEED.betaCount }, (_, i) =>
  E2E_FEED.betaProductSlug(i + 1),
);

test.beforeAll(seedE2eFeed);
test.afterAll(removeE2eFeed);

[
  { device: 'a phone', use: MOBILE },
  { device: 'a computer', use: COMPUTER },
].forEach(({ device, use }) => {
  test.describe(`Endless listings on ${device}`, () => {
    test.use(use);

    test.beforeEach(async ({ page }) => {
      await skipNotificationPrompt(page);
    });

    test('a long category loads on past its first page, without page numbers', async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await page.goto(`/product-category/${E2E_FEED.alphaSlug}`, {
        waitUntil: 'domcontentloaded',
      });
      // Newest first: the oldest is on the second page.
      const last = page
        .locator(`a[href$="/${E2E_FEED.alphaProductSlug(1)}"]`)
        .first();
      await scrollUntilVisible(page, last);
      // The first page is still there, above it.
      await expect(
        page
          .locator(
            `a[href$="/${E2E_FEED.alphaProductSlug(E2E_FEED.alphaCount)}"]`,
          )
          .first(),
      ).toBeAttached();
      await expect(page.getByRole('button', { name: /^\d+$/ })).toHaveCount(0);

      await scrollUntilVisible(
        page,
        feed(page).getByRole('heading', { name: FEED_TITLE }),
      );
      // Every one of its products is in the list, none in the feed.
      const slugs = await feedSlugs(page);
      alphaSlugs.forEach((slug) => expect(slugs).not.toContain(slug));
    });

    test('a category carries on into its neighbours, then ends', async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await page.goto(`/product-category/${E2E_FEED.betaSlug}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(
        page.locator(`a[href$="/${E2E_FEED.betaProductSlug(1)}"]`).first(),
      ).toBeVisible({ timeout: 60_000 });

      await scrollUntilVisible(
        page,
        feed(page).getByRole('heading', { name: FEED_TITLE }),
      );
      await expect(page.getByTestId('feed-end-of-results')).toHaveText(
        END_OF_RESULTS,
      );

      const slugs = await scrollFeedToEnd(page);

      // Nearest first: the sibling category, all of it, over two feed pages.
      expect(slugs.slice(0, E2E_FEED.alphaCount).sort()).toEqual(
        [...alphaSlugs].sort(),
      );
      // Then further out: the main e2e catalog.
      expect(slugs).toContain(E2E_CATALOG.productSlug);
      // Never the category's own products, nor anything out of stock.
      betaSlugs.forEach((slug) => expect(slugs).not.toContain(slug));
      expect(slugs).not.toContain(E2E_FEED.soldOutSlug);
      // The list above still lists the sold-out one.
      await expect(
        page.locator(`a[href$="/${E2E_FEED.soldOutSlug}"]`).first(),
      ).toBeAttached();
    });

    test('a filtered category says the filters ran out, then suggests every other brand', async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await page.goto(
        `/product-category/${E2E_FEED.betaSlug}?brandIds=${E2E_FEED.brandTwoUuid}`,
        { waitUntil: 'domcontentloaded' },
      );
      await expect(
        page.locator(`a[href$="/${E2E_FEED.betaProductSlug(1)}"]`).first(),
      ).toBeVisible({ timeout: 60_000 });
      // The filtered list leaves Beta 3 (brand One) out.
      await expect(
        page.locator(
          `a[href$="/${E2E_FEED.betaProductSlug(3)}"]:not([data-testid=endless-feed] a)`,
        ),
      ).toHaveCount(0);

      await scrollUntilVisible(
        page,
        feed(page).getByRole('heading', { name: FEED_TITLE }),
      );
      await expect(page.getByTestId('feed-end-of-results')).toHaveText(
        END_OF_FILTERED_RESULTS,
      );

      const slugs = await scrollFeedToEnd(page);

      // The filters are dropped: the rest of Beta (another brand) comes first,
      // then the sibling category, then further out.
      expect(slugs[0]).toBe(E2E_FEED.betaProductSlug(3));
      expect(slugs.slice(1, 1 + E2E_FEED.alphaCount).sort()).toEqual(
        [...alphaSlugs].sort(),
      );
      expect(slugs).toContain(E2E_CATALOG.productSlug);
      // Nothing the filtered list showed, and each card once.
      [
        E2E_FEED.betaProductSlug(1),
        E2E_FEED.betaProductSlug(2),
        E2E_FEED.soldOutSlug,
      ].forEach((slug) => expect(slugs).not.toContain(slug));
      expect(new Set(slugs).size).toBe(slugs.length);
    });

    test('back from a feed product brings the feed and the place back', async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await page.goto(`/product-category/${E2E_FEED.betaSlug}`, {
        waitUntil: 'domcontentloaded',
      });
      // Load into the second feed page, past the first 20 cards.
      await expect
        .poll(
          async () => {
            await page.evaluate(() =>
              window.scrollTo(0, document.documentElement.scrollHeight),
            );
            return (await feedSlugs(page)).length;
          },
          { timeout: 60_000 },
        )
        .toBeGreaterThan(20);

      const card = feed(page)
        .locator(`a[href$="/${E2E_FEED.alphaProductSlug(1)}"]`)
        .first();
      await card.scrollIntoViewIfNeeded();
      // Where the page was at the tap itself: the click may still scroll the
      // card clear of the sticky header after a position read here.
      await page.evaluate(() => {
        document.addEventListener(
          'pointerdown',
          () => {
            (window as unknown as { tapY: number }).tapY = window.scrollY;
          },
          { capture: true, once: true },
        );
      });
      await card.click();
      const before = await page.evaluate(
        () => (window as unknown as { tapY: number }).tapY,
      );
      await expect(page).toHaveURL(
        new RegExp(`/product/${E2E_FEED.alphaProductSlug(1)}$`),
        { timeout: 60_000 },
      );
      // The product page's own feed, so its request is out of the way.
      await scrollUntilVisible(
        page,
        feed(page).getByRole('heading', { name: FEED_TITLE }),
      );

      const feedRequests: string[] = [];
      page.on('request', (request) => {
        if (new URL(request.url()).pathname === '/api/product/feed') {
          feedRequests.push(request.url());
        }
      });
      await page.goBack();
      await expect(page).toHaveURL(
        new RegExp(`/product-category/${E2E_FEED.betaSlug}$`),
      );
      const tapped = feed(page)
        .locator(`a[href$="/${E2E_FEED.alphaProductSlug(1)}"]`)
        .first();
      await expect(tapped).toBeVisible({ timeout: 30_000 });
      // Back exactly where it was. Cards used to render a taller price spinner
      // for a frame, so the page shrank after the scroll was restored and came
      // back hundreds of pixels short.
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeGreaterThan(before - 50);
      expect(await page.evaluate(() => window.scrollY)).toBeLessThan(
        before + 50,
      );
      // And the tapped card is on screen again.
      await expect(tapped).toBeInViewport();
      // The restored pages came from memory, not from the API.
      const firstPage = feedRequests.filter(
        (url) => !new URL(url).searchParams.get('cursor'),
      );
      expect(firstPage).toEqual([]);
    });
  });
});

test.describe('Endless feed on a phone', () => {
  test.use(MOBILE);

  test.beforeEach(async ({ page }) => {
    await skipNotificationPrompt(page);
  });

  test('a product page suggests its own category first, without itself', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.goto(`/product/${E2E_FEED.betaProductSlug(1)}`, {
      waitUntil: 'domcontentloaded',
    });
    await scrollUntilVisible(
      page,
      feed(page).getByRole('heading', { name: FEED_TITLE }),
    );
    // No end-of-results line: there is no list above to end.
    await expect(page.getByTestId('feed-end-of-results')).toHaveCount(0);

    const slugs = await scrollFeedToEnd(page);
    expect(slugs.slice(0, 2).sort()).toEqual(
      [E2E_FEED.betaProductSlug(2), E2E_FEED.betaProductSlug(3)].sort(),
    );
    expect(slugs).not.toContain(E2E_FEED.betaProductSlug(1));
    expect(slugs).not.toContain(E2E_FEED.soldOutSlug);
    expect(slugs.slice(2, 2 + E2E_FEED.alphaCount).sort()).toEqual(
      [...alphaSlugs].sort(),
    );
  });

  test('home carries on under its sections without repeating a card', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await scrollUntilVisible(
      page,
      feed(page).getByRole('heading', { name: FEED_TITLE }),
    );

    const aboveFeed = await page
      .locator('a[href*="/product/"]')
      .evaluateAll((links) =>
        links
          .filter((a) => !a.closest('[data-testid="endless-feed"]'))
          .map((a) => a.getAttribute('href')),
      );
    const shown = new Set(aboveFeed.map(slugOf));
    expect(shown.size).toBeGreaterThan(0);

    const slugs = await scrollFeedToEnd(page);
    // No card twice: not one already on home, not one twice in the feed.
    expect(slugs.filter((slug) => shown.has(slug))).toEqual([]);
    expect(new Set(slugs).size).toBe(slugs.length);
    // Between them, home and its feed show every product in stock.
    [...alphaSlugs, ...betaSlugs, E2E_CATALOG.productSlug].forEach((slug) =>
      expect(shown.has(slug) || slugs.includes(slug)).toBe(true),
    );
    expect(slugs).not.toContain(E2E_FEED.soldOutSlug);
  });

  test('a feed card’s product view is tagged as coming from the feed', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.goto(`/product-category/${E2E_FEED.betaSlug}`, {
      waitUntil: 'domcontentloaded',
    });
    const card = feed(page).locator('a[href*="/product/"]').first();
    await scrollUntilVisible(page, card);
    const slug = slugOf(await card.getAttribute('href'));

    const { PrismaClient } = await import('@prisma/client');
    const prisma = new PrismaClient({
      datasources: { db: { url: process.env.DATABASE_URL } },
    });
    try {
      const product = await prisma.product.findUniqueOrThrow({
        where: { slug },
      });
      await card.click();
      await expect(page).toHaveURL(new RegExp(`/product/${slug}$`), {
        timeout: 60_000,
      });
      // Backgrounding the tab sends the queued events. The view is queued by
      // an effect after the route change, maybe after the URL already
      // matched, so every poll backgrounds the tab again.
      const sendQueued = () =>
        page.evaluate(() => {
          Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => 'hidden',
          });
          document.dispatchEvent(new Event('visibilitychange'));
        });
      await sendQueued();
      const vid = (await page.context().cookies()).find(
        (c) => c.name === 'xa_vid',
      )?.value;
      expect(vid).toBeTruthy();

      await expect
        .poll(
          async () => {
            await sendQueued();
            return (
              await prisma.analyticsEvent.findMany({
                where: {
                  visitorId: vid,
                  name: 'product_view',
                  entityId: product.id,
                },
                select: { props: true },
              })
            ).map((row) => row.props);
          },
          { timeout: 30_000 },
        )
        .toEqual([{ source: 'feed' }]);
    } finally {
      await prisma.$disconnect();
    }
  });
});

test.describe('Endless feed on a computer', () => {
  test.use(COMPUTER);

  test.beforeEach(async ({ page }) => {
    await skipNotificationPrompt(page);
  });

  test('a product page suggests its own category first, then the rest', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.goto(`/product/${E2E_FEED.betaProductSlug(1)}`, {
      waitUntil: 'domcontentloaded',
    });
    await scrollUntilVisible(
      page,
      feed(page).getByRole('heading', { name: FEED_TITLE }),
    );

    const slugs = await scrollFeedToEnd(page);
    expect(slugs.slice(0, 2).sort()).toEqual(
      [E2E_FEED.betaProductSlug(2), E2E_FEED.betaProductSlug(3)].sort(),
    );
    expect(slugs.slice(2, 2 + E2E_FEED.alphaCount).sort()).toEqual(
      [...alphaSlugs].sort(),
    );
    expect(slugs).not.toContain(E2E_FEED.betaProductSlug(1));
    expect(slugs).not.toContain(E2E_FEED.soldOutSlug);

    // Every row but the last is full: no gap where one page meets the next.
    const rowSizes = await feed(page)
      .locator('[data-testid="feed-chunk"] > div > *')
      .evaluateAll((cards) => {
        const rows = new Map<number, number>();
        cards.forEach((card) => {
          const top = Math.round(card.getBoundingClientRect().top);
          rows.set(top, (rows.get(top) ?? 0) + 1);
        });
        return [...rows.entries()].sort(([a], [b]) => a - b).map(([, n]) => n);
      });
    expect(rowSizes.length).toBeGreaterThan(3);
    expect(new Set(rowSizes.slice(0, -1))).toEqual(new Set([6]));
  });

  test('home carries on under its sections without repeating a card', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await scrollUntilVisible(
      page,
      feed(page).getByRole('heading', { name: FEED_TITLE }),
    );

    const aboveFeed = await page
      .locator('a[href*="/product/"]')
      .evaluateAll((links) =>
        links
          .filter((a) => !a.closest('[data-testid="endless-feed"]'))
          .map((a) => a.getAttribute('href')),
      );
    const shown = new Set(aboveFeed.map(slugOf));
    expect(shown.size).toBeGreaterThan(0);

    const slugs = await scrollFeedToEnd(page);
    expect(slugs.filter((slug) => shown.has(slug))).toEqual([]);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(slugs).not.toContain(E2E_FEED.soldOutSlug);
  });

  test('a listing keeps its filters in view, and a new filter starts at the top', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.goto(`/product-category/${E2E_FEED.alphaSlug}`, {
      waitUntil: 'domcontentloaded',
    });
    await scrollUntilVisible(
      page,
      feed(page).getByRole('heading', { name: FEED_TITLE }),
    );

    // The feed's cards stand in the list's columns.
    const lefts = await page
      .locator('a[href*="/product/"]')
      .evaluateAll((links) => {
        const at = (inFeed: boolean) => [
          ...new Set(
            links
              .filter(
                (a) => !!a.closest('[data-testid="feed-chunk"]') === inFeed,
              )
              .map((a) => Math.round(a.getBoundingClientRect().left)),
          ),
        ];
        return { list: at(false), feed: at(true) };
      });
    expect(lefts.feed.length).toBeGreaterThan(0);
    lefts.feed.forEach((left) => expect(lefts.list).toContain(left));

    // Deep in the list, but short of the footer, which pushes the rail away.
    await page
      .locator(`a[href$="/${E2E_FEED.alphaProductSlug(1)}"]`)
      .first()
      .evaluate((card) => card.scrollIntoView({ block: 'end' }));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
    const inStockOnly = page.getByText('Только в наличии', { exact: true });
    await expect(inStockOnly).toBeInViewport();
    await inStockOnly.click();

    await expect(page).toHaveURL(/inStock=1/);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(
      page
        .locator(
          `a[href$="/${E2E_FEED.alphaProductSlug(E2E_FEED.alphaCount)}"]`,
        )
        .first(),
    ).toBeInViewport();
  });
});
