import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks } from 'node-mocks-http';
import sharp from 'sharp';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import type * as Engine from '@/lib/suggestions/engine';
import type * as View from '@/lib/suggestions/view';
import type * as Files from '@/lib/suggestions/waitingImageFiles';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal, StaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;
type Upload = { field: string; bytes: Buffer };

const BOUNDARY = 'helperpictures';
const RUN = `pic${Date.now()}`;
const PASTED = 'https://example.com/pasted.jpg';

function multipart(fields: Record<string, string>, uploads: Upload[]): Buffer {
  const parts: Buffer[] = [];
  const part = (head: string, body: Buffer) =>
    parts.push(
      Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; ${head}`),
      Buffer.from('\r\n\r\n'),
      body,
      Buffer.from('\r\n'),
    );
  Object.entries(fields).forEach(([name, value]) =>
    part(`name="${name}"`, Buffer.from(value)),
  );
  uploads.forEach(({ field, bytes }) =>
    part(
      `name="${field}"; filename="a.jpg"\r\nContent-Type: image/jpeg`,
      bytes,
    ),
  );
  parts.push(Buffer.from(`--${BOUNDARY}--\r\n`));
  return Buffer.concat(parts);
}

describe('Helper picture changes on the product routes (integration)', () => {
  let prisma: PrismaClient;
  let engine: typeof Engine;
  let files: typeof Files;
  let view: typeof View;
  let handler: Handler;
  let categoryHandler: Handler;
  let priceHandler: Handler;
  let categoriesDir: string;
  let ann: StaffPrincipal;
  let bob: StaffPrincipal;
  let admin: StaffPrincipal;
  let brandId: string;
  let categoryId: string;
  let productId: string;
  let root: string;
  let productsDir: string;
  let waitingDir: string;
  let jpeg: Buffer;
  let first: string;
  let second: string;
  let n = 0;

  type Options = { uploads?: Upload[]; who?: StaffPrincipal };

  const send = async (
    route: Handler,
    method: 'POST' | 'PUT',
    query: Record<string, string>,
    fields: Record<string, string>,
    { uploads = [], who = ann }: Options = {},
  ) => {
    const { req: mock, res } = createMocks({
      method,
      url: '/api/product',
      query,
      cookies: {},
      headers: {
        authorization: `Bearer ${who.accessToken}`,
        'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
      },
    });
    const req = Object.assign(Readable.from(multipart(fields, uploads)), {
      url: mock.url,
      method,
      headers: mock.headers,
      query: mock.query,
      cookies: {},
    });
    await route(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    const raw = res._getData() as string;
    return { status: res._getStatusCode(), body: JSON.parse(raw) };
  };

  const save = (fields: Record<string, string> = {}, options: Options = {}) =>
    send(handler, 'PUT', { productId }, fields, options);

  const upload = (index = 0, bytes = jpeg) => ({
    field: `imageUrl${index}`,
    bytes,
  });
  const json = (value: unknown) => JSON.stringify(value);

  const product = () =>
    prisma.product.findUniqueOrThrow({ where: { id: productId } });
  const shopFiles = () => fs.readdirSync(productsDir).sort();
  const waitingFiles = () =>
    fs.existsSync(waitingDir) ? fs.readdirSync(waitingDir) : [];
  const waiting = () =>
    prisma.suggestion.findMany({
      where: { status: 'WAITING' },
      orderBy: [{ field: 'asc' }],
    });
  const pictures = async () => {
    const rows = await prisma.suggestion.findMany({
      where: { status: 'WAITING', action: 'product.images' },
    });
    expect(rows).toHaveLength(1);
    return { id: rows[0].id, list: rows[0].newValue as string[] };
  };
  const approve = (id: string) =>
    engine.approveSuggestion(
      id,
      { id: admin.userId, name: 'Admin' },
      { revalidator: { revalidate: async () => undefined } },
    );

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-pictures-'));
    productsDir = path.join(root, 'products');
    waitingDir = path.join(root, 'waiting');
    fs.mkdirSync(productsDir);
    vi.stubEnv('PRODUCT_IMAGES_DIR', productsDir);
    vi.stubEnv('COMPRESSED_PRODUCT_IMAGES_DIR', path.join(root, 'compressed'));
    vi.stubEnv('WAITING_IMAGES_DIR', waitingDir);
    categoriesDir = path.join(root, 'categories');
    fs.mkdirSync(categoriesDir);
    vi.stubEnv('CATEGORY_IMAGES_DIR', categoriesDir);
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    engine = await import('@/lib/suggestions/engine');
    files = await import('@/lib/suggestions/waitingImageFiles');
    view = await import('@/lib/suggestions/view');
    handler = (await import('@/pages/api/product/index.page'))
      .default as Handler;
    categoryHandler = (await import('@/pages/api/category.page'))
      .default as Handler;
    priceHandler = (await import('@/pages/api/prices/index.page'))
      .default as Handler;
    ann = await createStaffPrincipal(prisma, UserRole.HELPER);
    bob = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    await prisma.user.update({
      where: { id: ann.userId },
      data: { name: 'Ann' },
    });
    brandId = (await prisma.brand.create({ data: { name: `${RUN} Acme` } })).id;
    categoryId = (
      await prisma.category.create({
        data: { name: json({ en: 'Phones' }), slug: `${RUN}-phones` },
      })
    ).id;
    jpeg = await sharp({
      create: { width: 300, height: 200, channels: 3, background: '#0a0' },
    })
      .jpeg()
      .toBuffer();
  }, 180_000);

  beforeEach(async () => {
    n += 1;
    await prisma.suggestion.deleteMany({});
    [productsDir, waitingDir].forEach((dir) =>
      fs.rmSync(dir, { recursive: true, force: true }),
    );
    fs.mkdirSync(productsDir);
    [first, second] = ['a', 'b'].map((name) => {
      // Unique across files: they share the database, and a name in use is kept.
      const file = path.join(productsDir, `${RUN}-${name}${n}.jpg`);
      fs.writeFileSync(file, jpeg);
      return file;
    });
    productId = (
      await prisma.product.create({
        data: {
          name: json({ en: `${RUN} Phone ${n}` }),
          slug: `${RUN}-phone-${n}`,
          categoryId,
          brandId,
          imgUrls: [first, second],
        },
      })
    ).id;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await prisma.suggestion.deleteMany({});
    await prisma.product.deleteMany({ where: { categoryId } });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it.each<[string, () => [Record<string, string>, Upload[]], () => unknown[]]>([
    [
      'add',
      () => [{}, [upload()]],
      () => [first, second, expect.stringMatching(/^waiting:/)],
    ],
    ['remove', () => [{ deleteImageUrls: json([first]) }, []], () => [second]],
    [
      'replace',
      () => [
        {
          deleteImageUrls: json([first]),
          imageOrder: json(['file:0', second]),
        },
        [upload()],
      ],
      () => [expect.stringMatching(/^waiting:/), second],
    ],
    [
      'reorder',
      () => [{ imageOrder: json([second, first]) }, []],
      () => [second, first],
    ],
    [
      'pasted link',
      () => [{ imageUrls: json([PASTED]) }, []],
      () => [first, second, PASTED],
    ],
  ])('suggests %s and changes nothing live', async (_what, form, wanted) => {
    const before = await product();
    const onDisk = shopFiles();
    const [fields, uploads] = form();

    const { status, body } = await save(fields, { uploads });

    expect([status, body.code]).toEqual([202, 'SENT_FOR_APPROVAL']);
    expect((await pictures()).list).toEqual(wanted());
    expect(await product()).toEqual(before);
    expect(shopFiles()).toEqual(onDisk);
  });

  it('extends the same Helper’s waiting list, from either screen', async () => {
    await save({}, { uploads: [upload()] });
    const one = await pictures();

    // A screen showing the live pictures.
    await save({ imageUrls: json([PASTED]) });
    const two = await pictures();
    expect(two.list).toEqual([...one.list, PASTED]);

    // A screen showing the waiting ones: removes the upload again.
    await save({
      imagesBase: two.id,
      deleteImageUrls: json([one.list[2]]),
      imageOrder: json([PASTED, first, second]),
    });
    expect((await pictures()).list).toEqual([PASTED, first, second]);
  });

  it('keeps the waiting order when a live screen only adds a picture', async () => {
    await save({ imageOrder: json([second, first]) });

    await save(
      { imageOrder: json([first, second, 'file:0']) },
      { uploads: [upload()] },
    );

    expect((await pictures()).list).toEqual([
      second,
      first,
      expect.stringMatching(/^waiting:/),
    ]);
  });

  it('leaves a waiting list alone on a save that keeps the live pictures', async () => {
    await save({ imageOrder: json([second, first]) });
    const before = await pictures();

    const { status } = await save({
      imageOrder: json([first, second]),
      name: json({ en: `${RUN} Renamed` }),
    });

    expect(status).toBe(202);
    expect(await pictures()).toEqual(before);
  });

  it('refuses a screen that showed another list', async () => {
    await save({}, { uploads: [upload()] });
    const shown = await pictures();
    await save({ imageUrls: json([PASTED]) });
    const kept = await pictures();
    const stored = waitingFiles();

    const { status, body } = await save(
      { imagesBase: shown.id, name: json({ en: `${RUN} Renamed` }) },
      { uploads: [upload()] },
    );

    expect([status, body.code]).toEqual([409, 'SUGGESTION_BLOCKED']);
    expect(await waiting()).toHaveLength(1);
    expect(await pictures()).toEqual(kept);
    expect(waitingFiles()).toEqual(stored);
  });

  it('takes the waiting list back when it is the live one again', async () => {
    await save({ imageOrder: json([second, first]) });
    const shown = await pictures();

    const { status, body } = await save({
      imagesBase: shown.id,
      imageOrder: json([first, second]),
    });

    expect([status, body.code, body.data.replaced]).toEqual([
      400,
      'SUGGESTION_NOTHING_CHANGED',
      [shown.id],
    ]);
    expect(await waiting()).toEqual([]);
  });

  it('saves text and pictures together, and applies them on approval', async () => {
    const { status, body } = await save(
      { name: json({ en: `${RUN} New name` }) },
      { uploads: [upload()] },
    );

    expect(status).toBe(202);
    const rows = await waiting();
    expect(rows.map((row) => row.field)).toEqual(['images', 'name.en']);
    expect(body.data.suggestionIds).toHaveLength(2);
    expect(new Set(rows.map((row) => row.groupId)).size).toBe(1);

    expect((await approve(rows[0].id)).ok).toBe(true);
    const live = await product();
    expect(live.imgUrls.slice(0, 2)).toEqual([first, second]);
    expect(fs.existsSync(live.imgUrls[2])).toBe(true);
    expect(path.dirname(live.imgUrls[2])).toBe(productsDir);
  });

  it('keeps the live pictures on rejection, and the sweep removes the upload', async () => {
    const before = await product();
    await save({}, { uploads: [upload()] });
    const { id } = await pictures();

    await engine.rejectSuggestion(
      id,
      { id: admin.userId, name: 'Admin' },
      'Bad picture',
    );
    await files.sweepWaitingImages({
      graceMs: 0,
      now: new Date(Date.now() + 1),
    });

    expect(await product()).toEqual(before);
    expect(waitingFiles()).toEqual([]);
  });

  it('tells a second Helper who holds the pictures and keeps nothing of theirs', async () => {
    await save({ imageOrder: json([second, first]) });

    const { status, body } = await save(
      { name: json({ en: `${RUN} Bob` }) },
      { uploads: [upload()], who: bob },
    );

    expect([status, body.code, body.data]).toEqual([
      409,
      'SUGGESTION_HELD',
      { holderName: 'Ann' },
    ]);
    expect(await waiting()).toHaveLength(1);
    expect(waitingFiles()).toEqual([]);
  });

  it('keeps nothing when a picture or another part is refused', async () => {
    const bad = await save(
      { name: json({ en: `${RUN} Bad` }) },
      { uploads: [upload(0), upload(1, Buffer.from('not a picture'))] },
    );
    expect([bad.status, bad.body.code]).toEqual([400, 'SUGGESTION_INVALID']);

    const huge = await save(
      {},
      { uploads: [upload(0, Buffer.alloc(11 * 1024 * 1024))] },
    );
    expect([huge.status, huge.body.code]).toEqual([400, 'SUGGESTION_INVALID']);

    const taken = await save({ brandId: 'missing' }, { uploads: [upload()] });
    expect(taken.body.code).toBe('SUGGESTION_INVALID');

    const local = await save({ imageUrls: json([`${productsDir}/x.jpg`]) });
    const foreign = await save({
      imageUrls: json([
        'waiting:someone_00000000-0000-4000-8000-000000000000.jpg',
      ]),
    });
    [local, foreign].forEach(({ status, body }) =>
      expect([status, body.message]).toEqual([400, 'Picture not found']),
    );

    expect(await waiting()).toEqual([]);
    expect(waitingFiles()).toEqual([]);
    expect(shopFiles()).toHaveLength(2);
  });

  it('says when there is no room for more waiting pictures', async () => {
    fs.mkdirSync(waitingDir);
    const filler = path.join(waitingDir, 'filler');
    fs.writeFileSync(filler, '');
    fs.truncateSync(filler, 500 * 1024 * 1024);

    const { status, body } = await save(
      { name: json({ en: `${RUN} Full` }) },
      { uploads: [upload()] },
    );

    expect([status, body.code]).toEqual([409, 'SUGGESTION_IMAGES_FULL']);
    expect(await waiting()).toEqual([]);
    expect(waitingFiles()).toEqual(['filler']);
  });

  it('is outdated after an admin change, and the next save starts from live', async () => {
    await save({ imageOrder: json([second, first]) });
    const old = await pictures();
    // The admin screen's direct save works as before and ignores `imagesBase`.
    const direct = await save(
      { deleteImageUrls: json([first]), imagesBase: old.id },
      { who: admin },
    );
    expect(direct.status).toBe(200);
    expect((await product()).imgUrls).toEqual([second]);

    await save({ imageUrls: json([PASTED]) });

    expect((await pictures()).list).toEqual([second, PASTED]);
    expect(
      (await prisma.suggestion.findUniqueOrThrow({ where: { id: old.id } }))
        .status,
    ).toBe('OUTDATED');
  });

  describe('on a product that is not made yet', () => {
    const name = () => `${RUN} New ${n}`;
    const fields = (extra: Record<string, string> = {}) => ({
      name: json({ en: name() }),
      categoryId,
      brandId,
      description: '',
      price: '',
      tags: '[]',
      isOutOfStock: 'false',
      ...extra,
    });
    const create = (extra?: Record<string, string>, options?: Options) =>
      send(handler, 'POST', {}, fields(extra), options);
    const edit = (
      placeholder: string,
      extra: Record<string, string> = {},
      options: Options = {},
    ) => send(handler, 'PUT', { productId: placeholder }, extra, options);

    const made = () =>
      prisma.product.findFirst({ where: { name: { contains: name() } } });
    const rowOf = (id: string) =>
      prisma.suggestion.findUniqueOrThrow({
        where: { id },
        include: { parents: true },
      });
    const parentsOf = async (id: string) =>
      (await rowOf(id)).parents.map((row) => row.action);
    const decider = () => ({ id: admin.userId, name: 'Admin' });
    const refreshed: string[] = [];
    const revalidator = {
      revalidate: async (page: string) => {
        refreshed.push(page);
      },
    };
    const bulk = (ids: string[]) =>
      engine.approveSuggestions(ids, decider(), { revalidator });
    const sweep = () =>
      files.sweepWaitingImages({ graceMs: 0, now: new Date(Date.now() + 1) });
    const cardsOf = async (placeholder: string) =>
      (
        await view.approvalItemList(
          { userId: admin.userId, canDecide: true },
          'product',
          [placeholder],
        )
      ).items;
    const warningsOf = async (placeholder: string) =>
      (await cardsOf(placeholder)).find(
        (item) => item.action === 'product.create',
      )!.warnings;

    const newOne = async (withImage = true) => {
      const { status, body } = await create(
        {},
        { uploads: withImage ? [upload()] : [] },
      );
      expect([status, body.code]).toEqual([202, 'SENT_FOR_APPROVAL']);
      const [parent, child] = body.data.suggestionIds as string[];
      const placeholder = body.data.placeholderIds[0] as string;
      return { parent, child, placeholder };
    };

    it.each(['one by one', 'in bulk'])(
      'suggests the product and its pictures, approved %s',
      async (how) => {
        const onDisk = shopFiles();
        const { body } = await create(
          {
            imageUrls: json([PASTED]),
            imageOrder: json(['file:1', PASTED, 'file:0']),
          },
          { uploads: [upload(0), upload(1)] },
        );
        const [parent, child] = body.data.suggestionIds as string[];
        const placeholder = body.data.placeholderIds[0] as string;

        expect((await pictures()).list).toEqual([
          expect.stringMatching(/^waiting:/),
          PASTED,
          expect.stringMatching(/^waiting:/),
        ]);
        expect(await rowOf(child)).toMatchObject({
          itemId: placeholder,
          groupId: (await rowOf(parent)).groupId,
        });
        expect(await made()).toBeNull();
        expect(shopFiles()).toEqual(onDisk);
        const cards = await cardsOf(placeholder);
        const [made1, shown] = [parent, child].map(
          (id) => cards.find((item) => item.id === id)!,
        );
        expect(made1.warnings).toEqual([]);
        expect(shown).toMatchObject({
          itemName: name(),
          parentIds: [parent],
          group: made1.group,
          pictures: { before: [] },
        });

        expect(await approve(child)).toMatchObject({
          ok: false,
          code: 'PARENT_NOT_APPROVED',
        });
        if (how === 'in bulk') {
          expect(await bulk([child, parent])).toMatchObject([
            { outcome: { ok: true } },
            { outcome: { ok: true } },
          ]);
        } else {
          expect((await approve(parent)).ok).toBe(true);
          expect((await approve(child)).ok).toBe(true);
        }

        const { imgUrls } = (await made())!;
        expect(imgUrls[1]).toBe(PASTED);
        [imgUrls[0], imgUrls[2]].forEach((file) => {
          expect(path.dirname(file)).toBe(productsDir);
          expect(fs.existsSync(file)).toBe(true);
        });
      },
    );

    it.each(['rejecting', 'withdrawing', 'deleting'])(
      '%s the product closes its pictures and frees their files',
      async (how) => {
        const { parent, child, placeholder } = await newOne();

        if (how === 'rejecting') {
          await engine.rejectSuggestion(parent, decider(), 'No');
        } else if (how === 'withdrawing') {
          await engine.withdrawSuggestion(parent, ann.userId);
        } else {
          const { req, res } = createMocks({
            method: 'DELETE',
            query: { productId: placeholder },
            headers: { authorization: `Bearer ${ann.accessToken}` },
          });
          await handler(
            req as unknown as NextApiRequest,
            res as unknown as NextApiResponse,
          );
          expect(res._getStatusCode()).toBe(200);
        }
        await sweep();

        expect(await waiting()).toEqual([]);
        expect((await rowOf(child)).status).toBe(
          how === 'rejecting' ? 'REJECTED' : 'WITHDRAWN',
        );
        expect(waitingFiles()).toEqual([]);
        expect(await made()).toBeNull();
      },
    );

    it('warns again once the waiting pictures are rejected', async () => {
      const { child, placeholder } = await newOne();
      expect(await warningsOf(placeholder)).toEqual([]);

      await engine.rejectSuggestion(child, decider(), 'Blurry');

      expect(await warningsOf(placeholder)).toEqual(['approvalWarningNoImage']);
    });

    it('adds, reorders, replaces and removes waiting pictures', async () => {
      const onDisk = shopFiles();
      const { placeholder } = await newOne(false);
      expect(await warningsOf(placeholder)).toEqual(['approvalWarningNoImage']);

      const added = await edit(
        placeholder,
        { name: json({ en: `${name()} renamed` }) },
        { uploads: [upload()] },
      );
      expect(added.status).toBe(202);
      expect(added.body.data.placeholderIds).toEqual([placeholder]);
      const one = await pictures();
      expect(await parentsOf(one.id)).toEqual(['product.create']);

      // A text save alone keeps the pictures under the new creation.
      await edit(placeholder, { name: json({ en: name() }) });
      expect((await pictures()).id).toBe(one.id);
      expect(await parentsOf(one.id)).toEqual(['product.create']);

      await edit(placeholder, { imageUrls: json([PASTED]) });
      const two = await pictures();
      expect(two.list).toEqual([...one.list, PASTED]);

      await edit(placeholder, {
        imagesBase: two.id,
        imageOrder: json([PASTED, ...one.list]),
      });
      const three = await pictures();
      expect(three.list).toEqual([PASTED, ...one.list]);

      await edit(
        placeholder,
        { imagesBase: three.id, deleteImageUrls: json(one.list) },
        { uploads: [upload()] },
      );
      const four = await pictures();
      expect(four.list).toEqual([PASTED, expect.stringMatching(/^waiting:/)]);
      expect(four.list[1]).not.toBe(one.list[0]);

      const stale = await edit(
        placeholder,
        { imagesBase: three.id },
        { uploads: [upload()] },
      );
      expect(stale.body.code).toBe('SUGGESTION_BLOCKED');

      // Removing the last one, along with a rename, withdraws the pictures.
      const removed = await edit(placeholder, {
        name: json({ en: `${name()} last` }),
        imagesBase: four.id,
        deleteImageUrls: json(four.list),
      });
      expect(removed.body.data.replaced).toContain(four.id);
      await sweep();

      expect(await waiting()).toMatchObject([{ action: 'product.create' }]);
      expect(await warningsOf(placeholder)).toEqual(['approvalWarningNoImage']);
      expect(waitingFiles()).toEqual([]);
      expect(shopFiles()).toEqual(onDisk);
      expect(await made()).toBeNull();
    });

    it('refuses another Helper and keeps nothing of theirs', async () => {
      const { placeholder } = await newOne(false);

      const { status } = await edit(
        placeholder,
        {},
        { uploads: [upload()], who: bob },
      );

      expect(status).toBe(404);
      expect(await waiting()).toHaveLength(1);
      expect(waitingFiles()).toEqual([]);
    });

    it('keeps nothing of a refused create', async () => {
      const bad = await create(
        {},
        { uploads: [upload(0), upload(1, Buffer.from('not a picture'))] },
      );
      const taken = await create(
        { name: json({ en: `${RUN} Phone ${n}` }) },
        { uploads: [upload()] },
      );

      expect([bad.status, taken.status]).toEqual([400, 400]);
      expect(await waiting()).toEqual([]);
      expect(waitingFiles()).toEqual([]);
    });

    /** A new category with a picture, then a price, then the product. */
    const chain = async () => {
      const category = await send(
        categoryHandler,
        'POST',
        {},
        { name: json({ en: `${RUN} Shelf ${n}` }) },
        { uploads: [{ field: 'imageUrl', bytes: jpeg }] },
      );
      const [shelf, shelfPicture] = category.body.data.suggestionIds;
      const shelfId = category.body.data.placeholderIds[0] as string;

      const { req, res } = createMocks({
        method: 'POST',
        url: '/api/prices',
        cookies: {},
        headers: { authorization: `Bearer ${ann.accessToken}` },
        body: {
          name: `${RUN} Price ${n}`,
          price: '10',
          priceInTmt: '200',
          categoryId: shelfId,
        },
      });
      await priceHandler(
        req as unknown as NextApiRequest,
        res as unknown as NextApiResponse,
      );
      const price = JSON.parse(res._getData() as string);
      const [priceRow] = price.data.suggestionIds;

      const sentProduct = await create(
        {
          categoryId: shelfId,
          price: `[${price.data.placeholderIds[0]}]`,
        },
        { uploads: [upload()] },
      );
      const [productRow, productPictures] = sentProduct.body.data.suggestionIds;
      return {
        ids: [shelf, shelfPicture, priceRow, productRow, productPictures],
        placeholder: sentProduct.body.data.placeholderIds[0] as string,
      };
    };

    const liveShop = async () => ({
      categories: await prisma.category.findMany({ orderBy: { id: 'asc' } }),
      prices: await prisma.prices.findMany({ orderBy: { id: 'asc' } }),
      products: await prisma.product.findMany({ orderBy: { id: 'asc' } }),
      categoryFiles: fs.readdirSync(categoriesDir),
      productFiles: shopFiles(),
    });

    afterEach(async () => {
      await prisma.product.deleteMany({
        where: { name: { contains: name() } },
      });
      await prisma.prices.deleteMany({
        where: { name: { startsWith: RUN } },
      });
      await prisma.category.deleteMany({
        where: { name: { contains: `${RUN} Shelf` } },
      });
    });

    it('approves a new category, price and product with pictures', async () => {
      const { ids, placeholder } = await chain();
      const [shelf, ...rest] = ids;
      const cards = await cardsOf(placeholder);
      const shelfKey = (await rowOf(shelf)).itemId;
      cards.forEach((card) => expect(card.group.key).toContain(shelfKey));
      refreshed.length = 0;

      const results = await bulk([...rest].reverse().concat(shelf));
      if (results === 'TOO_MANY_AT_ONCE') throw new Error(results);

      expect(results.map((r) => r.outcome.ok)).toEqual(ids.map(() => true));
      const sold = (await made())!;
      const category = await prisma.category.findUniqueOrThrow({
        where: { id: sold.categoryId! },
      });
      expect(fs.existsSync(category.imgUrl!)).toBe(true);
      expect(sold.imgUrls).toHaveLength(1);
      expect(fs.existsSync(sold.imgUrls[0])).toBe(true);
      expect(
        await prisma.prices.findFirstOrThrow({
          where: { name: `${RUN} Price ${n}` },
        }),
      ).toMatchObject({ categoryId: category.id, productId: sold.id });
      await vi.waitFor(() => {
        const pages = refreshed.join(' ');
        expect(pages).toContain(`/product/${sold.slug}`);
        expect(pages).toContain(`/category/${category.slug}`);
      });
    });

    it('changes nothing live when the new category is rejected', async () => {
      const before = await liveShop();
      const { ids } = await chain();
      expect(waitingFiles().length).toBeGreaterThan(0);

      await engine.rejectSuggestion(ids[0], decider(), 'No');
      await sweep();

      const statuses = await Promise.all(
        ids.map(async (id) => (await rowOf(id)).status),
      );
      expect(statuses).toEqual(ids.map(() => 'REJECTED'));
      expect(await liveShop()).toEqual(before);
      expect(waitingFiles()).toEqual([]);
    });
  });
});
