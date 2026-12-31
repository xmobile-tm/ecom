import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PrismaClient, Suggestion } from '@prisma/client';
import sharp from 'sharp';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import type * as Writes from '@/lib/productWrites';
import type * as Engine from '@/lib/suggestions/engine';
import type * as Registry from '@/lib/suggestions/registry';
import type * as Files from '@/lib/suggestions/waitingImageFiles';
import type * as View from '@/lib/suggestions/view';
import type * as Store from '@/lib/suggestions/waitingImages';

import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const RUN = `img${Date.now()}`;
const PASTED = 'https://example.com/pasted.jpg';
const sleep = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe('Product images suggestion handler (integration)', () => {
  let prisma: PrismaClient;
  let engine: typeof Engine;
  let registry: typeof Registry;
  let store: typeof Store;
  let files: typeof Files;
  let writes: typeof Writes;
  let view: typeof View;

  let ann: { id: string; name: string };
  let bob: { id: string; name: string };
  let boss: { id: string; name: string };
  let brandId: string;
  let categoryId: string;
  let productId: string;
  let root: string;
  let productsDir: string;
  let first: string;
  let second: string;
  let n = 0;
  const revalidate = vi.fn(async () => {});

  const suggest = (author: typeof ann, newValue: unknown, id = productId) =>
    engine.suggestChange({
      author,
      action: 'product.images',
      itemType: 'product',
      itemId: id,
      field: 'images',
      newValue,
    });
  const made = async (newValue: unknown, author = ann) => {
    const outcome = await suggest(author, newValue);
    if (outcome.ok === false) {
      throw new Error(`refused: ${outcome.code} ${outcome.reason ?? ''}`);
    }
    return outcome.suggestion;
  };
  const approve = (id: string) =>
    engine.approveSuggestion(id, boss, { revalidator: { revalidate } });
  const describeRow = (row: Suggestion) =>
    registry.getSuggestionHandler('product.images')!.describe(row);

  const images = async () =>
    (await prisma.product.findUniqueOrThrow({ where: { id: productId } }))
      .imgUrls;
  const setImages = (imgUrls: string[]) =>
    prisma.product.update({ where: { id: productId }, data: { imgUrls } });
  const statusOf = async (id: string) =>
    (await prisma.suggestion.findUniqueOrThrow({ where: { id } })).status;
  const published = () =>
    fs.readdirSync(productsDir).filter((name) => name.startsWith('helper-'));

  const upload = async (owner = ann) =>
    store.saveWaitingImage(
      owner.id,
      await sharp({
        create: { width: 300, height: 200, channels: 3, background: '#0a0' },
      })
        .jpeg()
        .toBuffer(),
    );

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'images-int-'));
    productsDir = path.join(root, 'products');
    fs.mkdirSync(productsDir);
    vi.stubEnv('PRODUCT_IMAGES_DIR', productsDir);
    vi.stubEnv('COMPRESSED_PRODUCT_IMAGES_DIR', path.join(root, 'compressed'));
    vi.stubEnv('WAITING_IMAGES_DIR', path.join(root, 'waiting'));
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    engine = await import('@/lib/suggestions/engine');
    registry = await import('@/lib/suggestions/registry');
    store = await import('@/lib/suggestions/waitingImages');
    files = await import('@/lib/suggestions/waitingImageFiles');
    writes = await import('@/lib/productWrites');
    view = await import('@/lib/suggestions/view');

    const staff = async (name: string, grade: 'ADMIN' | 'FREE') => {
      const user = await prisma.user.create({
        data: {
          email: `${RUN}-${name}@test.local`,
          name,
          password: 'placeholder',
          grade,
        },
      });
      return { id: user.id, name };
    };
    ann = await staff('Ann', 'FREE');
    bob = await staff('Bob', 'FREE');
    boss = await staff('Boss', 'ADMIN');
    brandId = (await prisma.brand.create({ data: { name: `${RUN} Acme` } })).id;
    categoryId = (
      await prisma.category.create({
        data: { name: JSON.stringify({ en: 'Phones' }), slug: `${RUN}-phones` },
      })
    ).id;
  }, 180_000);

  beforeEach(async () => {
    vi.restoreAllMocks();
    revalidate.mockClear();
    await prisma.suggestion.deleteMany({});
    await prisma.adminActivity.deleteMany({ where: { userId: boss.id } });
    n += 1;
    fs.readdirSync(productsDir).forEach((name) =>
      fs.rmSync(path.join(productsDir, name)),
    );
    [first, second] = ['a', 'b'].map((name) => {
      const file = path.join(productsDir, `${name}${n}.jpg`);
      fs.writeFileSync(file, 'x');
      return file;
    });
    productId = (
      await prisma.product.create({
        data: {
          name: JSON.stringify({ en: `Phone ${n}` }),
          slug: `${RUN}-phone-${n}`,
          brandId,
          categoryId,
          imgUrls: [first, second],
        },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.product.deleteMany({ where: { slug: { startsWith: RUN } } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.brand.deleteMany({ where: { id: brandId } });
    await prisma.adminActivity.deleteMany({ where: { userId: boss.id } });
    await prisma.user.deleteMany({
      where: { id: { in: [ann.id, bob.id, boss.id] } },
    });
    await prisma.$disconnect();
    fs.rmSync(root, { recursive: true, force: true });
    teardownIntegrationWorker();
  });

  const cardOf = async (id: string) => {
    const [card] = await view.approvalCards(
      { userId: boss.id, canDecide: true },
      [await prisma.suggestion.findUniqueOrThrow({ where: { id } })],
    );
    return card;
  };
  const media = (file: string) => `/media/product/bad/${path.basename(file)}`;
  const waitingUrl = (ref: string) =>
    `/api/approvals/image?ref=${encodeURIComponent(ref)}&preview=1`;
  const picture = (
    key: string,
    url: string | null,
    change: string,
    main = false,
  ) => ({
    key,
    url,
    needsAuth: url?.startsWith('/api/') ?? false,
    change,
    main,
  });

  it('gives the cards the old and new pictures while waiting', async () => {
    const ref = await upload();
    const card = await cardOf((await made([second, PASTED, ref])).id);

    expect(card.pictures).toEqual({
      before: [
        picture(first, media(first), 'removed', true),
        picture(second, media(second), 'kept'),
      ],
      after: [
        picture(second, media(second), 'kept', true),
        picture(PASTED, PASTED, 'added'),
        picture(ref, waitingUrl(ref), 'added'),
      ],
    });

    const swapped = await cardOf((await made([second, first])).id);
    expect(swapped.pictures?.after.map((p) => p.change)).toEqual([
      'moved',
      'moved',
    ]);
  });

  it('gives an outdated card the live pictures too', async () => {
    const ref = await upload();
    const { id } = await made([first, second, ref]);
    fs.rmSync(first);
    await setImages([second]);
    await approve(id);

    const card = await cardOf(id);
    expect(card.status).toBe('OUTDATED');
    expect(card.pictures).toEqual({
      before: [
        picture(first, null, 'kept', true),
        picture(second, media(second), 'kept'),
      ],
      after: [
        picture(first, null, 'kept', true),
        picture(second, media(second), 'kept'),
        picture(ref, waitingUrl(ref), 'added'),
      ],
      live: [picture(second, media(second), 'kept', true)],
    });
    card.lines.forEach((line) => expect(line).not.toHaveProperty('live'));

    await engine.dismissSuggestion(id);
    expect((await cardOf(id)).pictures?.after[2].url).toBeNull();
  });

  it('offers no dead picture on a rejected or approved card', async () => {
    const refs = [await upload(), await upload()];
    const rejected = await made([refs[0], first]);
    await engine.rejectSuggestion(rejected.id, boss);
    expect((await cardOf(rejected.id)).pictures?.after).toEqual([
      picture(refs[0], null, 'added', true),
      picture(first, media(first), 'kept'),
    ]);

    const approved = await made([refs[1], PASTED, second]);
    await approve(approved.id);
    const card = await cardOf(approved.id);
    expect(card.status).toBe('APPROVED');
    // The card keeps where the upload went, so it can still be shown.
    const stored = (await images())[0];
    expect(card.pictures).toEqual({
      before: [
        picture(first, null, 'removed', true),
        picture(second, media(second), 'kept'),
      ],
      after: [
        picture(stored, media(stored), 'added', true),
        picture(PASTED, PASTED, 'added'),
        picture(second, media(second), 'kept'),
      ],
    });
  });

  it('holds one change per product and says what it does', async () => {
    const ref = await upload();
    const card = await made([second, ref]);

    expect(await images()).toEqual([first, second]);
    expect(published()).toEqual([]);
    expect(card.oldValue).toEqual([first, second]);
    expect(card.scopeKeys).toEqual(
      expect.arrayContaining([
        `product:${productId}`,
        `category:${categoryId}`,
      ]),
    );
    expect(await describeRow(card)).toEqual({
      itemName: `Phone ${n}`,
      pictureUrl: first,
      lines: [
        { label: 'approvalImagesAdded', from: null, to: '1' },
        { label: 'approvalImagesRemoved', from: null, to: '1' },
        { label: 'approvalImagesMain', from: null, to: null },
      ],
      pictures: {
        before: [first, second],
        after: [second, ref],
        owned: [first, second],
      },
      warnings: [],
    });

    expect(await suggest(bob, [first])).toMatchObject({
      code: 'HELD_BY_OTHER',
      heldBy: 'Ann',
    });
    const reorder = await made([second, first]);
    expect(await statusOf(card.id)).toBe('REPLACED');
    expect(
      (await describeRow(reorder)).lines.map((line) => line.label),
    ).toEqual(['approvalImagesReordered', 'approvalImagesMain']);

    const none = await made([]);
    expect((await describeRow(none)).warnings).toEqual([
      'approvalWarningNoImage',
    ]);
  });

  it('refuses anything but own pictures, links and the product own images', async () => {
    const other = path.join(productsDir, 'other.jpg');
    fs.writeFileSync(other, 'x');
    const theirs = await upload(bob);
    const gone = await upload();
    await files.deleteWaitingImage(gone);

    const refused = [
      [first, other],
      [first, '/etc/passwd'],
      [first, 'http://'],
      [first, 'file:///etc/passwd'],
      [first, 'waiting:../.env'],
      [first, first],
      [first, 1],
      'a.jpg',
      [first, theirs],
      [first, gone],
    ];
    // eslint-disable-next-line no-restricted-syntax
    for (const value of refused) {
      // eslint-disable-next-line no-await-in-loop
      expect([value, await suggest(ann, value)]).toMatchObject([
        value,
        { ok: false, code: 'REFUSED' },
      ]);
    }
    expect(await suggest(ann, [first, second])).toMatchObject({
      code: 'NOTHING_TO_SUGGEST',
    });

    // A correction is checked the same way.
    const card = await made([second, first]);
    expect(await engine.correctSuggestion(card.id, ann, [other])).toMatchObject(
      { code: 'REFUSED' },
    );
  });

  it('publishes, saves, logs once and refreshes pages on approval', async () => {
    const ref = await upload();
    const card = await made([ref, PASTED, second]);

    expect(await approve(card.id)).toMatchObject({ ok: true });

    const saved = await images();
    expect(saved).toEqual([expect.stringContaining('helper-'), PASTED, second]);
    const name = path.basename(saved[0]);
    expect(fs.existsSync(saved[0])).toBe(true);
    ['bad', 'good'].forEach((tier) =>
      expect(fs.existsSync(path.join(root, 'compressed', tier, name))).toBe(
        true,
      ),
    );
    expect(fs.existsSync(first)).toBe(false);
    expect(fs.existsSync(second)).toBe(true);

    await sleep(400);
    const log = await prisma.adminActivity.findMany({
      where: { userId: boss.id },
    });
    expect(log).toHaveLength(1);
    expect(log[0].meta).toMatchObject({
      imagesAdded: 2,
      imagesRemoved: 1,
      suggestedBy: 'Ann',
      approvedBy: 'Boss',
    });
    expect(revalidate).toHaveBeenCalled();
  });

  it('is outdated by an admin change and done when already live', async () => {
    const ref = await upload();
    const card = await made([first, second, ref]);
    await setImages([second, first]);
    expect(await approve(card.id)).toMatchObject({
      code: 'OUTDATED',
      suggestion: { liveValue: [second, first] },
    });
    expect(published()).toEqual([]);

    const next = await made([first]);
    await setImages([first]);
    expect(await approve(next.id)).toMatchObject({ code: 'ALREADY_DONE' });
  });

  it('changes nothing when rejected, and the sweep removes the pictures', async () => {
    const ref = await upload();
    const card = await made([ref]);
    const later = () => ({ now: new Date(Date.now() + 1000), graceMs: 0 });

    await files.sweepWaitingImages(later());
    expect(await files.waitingImageExists(ref)).toBe(true);

    await engine.rejectSuggestion(card.id, boss);
    await files.sweepWaitingImages(later());

    expect(await files.waitingImageExists(ref)).toBe(false);
    expect(await images()).toEqual([first, second]);
    expect(published()).toEqual([]);
  });

  it('keeps the card and no published file when the save does not happen', async () => {
    const refs = [await upload(), await upload()];
    const card = await made([first, ...refs]);

    // The second picture cannot be published.
    const real = store.publishWaitingProductImage;
    let calls = 0;
    const publish = vi
      .spyOn(store, 'publishWaitingProductImage')
      .mockImplementation(async (ref) => {
        calls += 1;
        if (calls > 1) throw new Error('disk full');
        return real(ref);
      });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await approve(card.id)).toMatchObject({
      code: 'APPLY_REFUSED',
      reason: 'Failed to save',
    });
    expect(published()).toEqual([]);

    // An admin saves while the pictures are being published.
    publish.mockImplementation(async (ref) => {
      await setImages([first]);
      return real(ref);
    });
    expect(await approve(card.id)).toMatchObject({ code: 'APPLY_REFUSED' });
    expect(await images()).toEqual([first]);
    expect(published()).toEqual([]);
    publish.mockRestore();
    await setImages([first, second]);

    const edit = vi
      .spyOn(writes, 'editProduct')
      .mockResolvedValueOnce({ success: false, message: 'no', status: 400 });
    expect(await approve(card.id)).toMatchObject({ reason: 'no' });
    expect(published()).toEqual([]);
    expect(await statusOf(card.id)).toBe('WAITING');

    edit.mockRejectedValueOnce(new Error('database down'));
    expect(await approve(card.id)).toMatchObject({ code: 'FAILED' });
    expect(published()).toEqual([]);
    expect(await images()).toEqual([first, second]);
  });
});
