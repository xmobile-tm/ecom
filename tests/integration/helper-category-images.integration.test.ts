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
type Options = { uploads?: Upload[]; who?: StaffPrincipal };

const BOUNDARY = 'helpercategory';
const RUN = `cat${Date.now()}`;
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

describe('Helper category picture changes (integration)', () => {
  let prisma: PrismaClient;
  let engine: typeof Engine;
  let view: typeof View;
  let files: typeof Files;
  let handler: Handler;
  let ann: StaffPrincipal;
  let bob: StaffPrincipal;
  let admin: StaffPrincipal;
  let categoryId: string;
  let root: string;
  let categoriesDir: string;
  let waitingDir: string;
  let jpeg: Buffer;
  let old: string;
  let n = 0;

  const send = async (
    method: 'POST' | 'PUT',
    query: Record<string, string>,
    fields: Record<string, string>,
    options: Options | undefined,
  ) => {
    const { uploads = [], who = ann } = options ?? {};
    const { req: mock, res } = createMocks({
      method,
      url: '/api/category',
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
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    const raw = res._getData() as string;
    return { status: res._getStatusCode(), body: JSON.parse(raw) };
  };

  const json = (value: unknown) => JSON.stringify(value);
  const save = (fields?: Record<string, string>, options?: Options) =>
    send('PUT', { categoryId }, fields ?? {}, options);
  const create = (fields?: Record<string, string>, options?: Options) =>
    send(
      'POST',
      {},
      { name: json({ en: `${RUN} New ${n}` }), ...fields },
      options,
    );
  const newCategories = () =>
    prisma.category.findMany({
      where: { slug: { startsWith: `${RUN}-new-` } },
    });
  const rowOf = (id: string) =>
    prisma.suggestion.findUniqueOrThrow({
      where: { id },
      include: { parents: true },
    });

  const upload = (field = 'imageUrl', bytes = jpeg) => ({ field, bytes });

  const category = () =>
    prisma.category.findUniqueOrThrow({ where: { id: categoryId } });
  const shopFiles = () => fs.readdirSync(categoriesDir).sort();
  const waitingFiles = () =>
    fs.existsSync(waitingDir) ? fs.readdirSync(waitingDir) : [];
  const waiting = () =>
    prisma.suggestion.findMany({
      where: { status: 'WAITING' },
      orderBy: [{ field: 'asc' }],
    });
  const picture = async () => {
    const rows = await prisma.suggestion.findMany({
      where: { status: 'WAITING', action: 'category.images' },
    });
    expect(rows).toHaveLength(1);
    return { id: rows[0].id, list: rows[0].newValue as string[] };
  };
  const decider = () => ({ id: admin.userId, name: 'Admin' });
  const approve = (id: string) =>
    engine.approveSuggestion(id, decider(), {
      revalidator: { revalidate: async () => undefined },
    });
  const sweep = () =>
    files.sweepWaitingImages({ graceMs: 0, now: new Date(Date.now() + 1) });
  const card = async () =>
    (
      await view.approvalItemList(
        { userId: admin.userId, canDecide: true },
        'category',
        [categoryId],
      )
    ).items.find((item) => item.action === 'category.images')!;

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-category-'));
    categoriesDir = path.join(root, 'categories');
    waitingDir = path.join(root, 'waiting');
    vi.stubEnv('CATEGORY_IMAGES_DIR', categoriesDir);
    vi.stubEnv('WAITING_IMAGES_DIR', waitingDir);
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    engine = await import('@/lib/suggestions/engine');
    view = await import('@/lib/suggestions/view');
    files = await import('@/lib/suggestions/waitingImageFiles');
    handler = (await import('@/pages/api/category.page')).default as Handler;
    ann = await createStaffPrincipal(prisma, UserRole.HELPER);
    bob = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    await prisma.user.update({
      where: { id: ann.userId },
      data: { name: 'Ann' },
    });
    jpeg = await sharp({
      create: { width: 300, height: 200, channels: 3, background: '#0a0' },
    })
      .jpeg()
      .toBuffer();
  }, 180_000);

  beforeEach(async () => {
    n += 1;
    await prisma.suggestion.deleteMany({});
    [categoriesDir, waitingDir].forEach((dir) =>
      fs.rmSync(dir, { recursive: true, force: true }),
    );
    fs.mkdirSync(categoriesDir);
    old = path.join(categoriesDir, `${RUN}-${n}.jpg`);
    fs.writeFileSync(old, jpeg);
    categoryId = (
      await prisma.category.create({
        data: {
          name: json({ en: `${RUN} Phones ${n}` }),
          slug: `${RUN}-phones-${n}`,
          imgUrl: old,
        },
      })
    ).id;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await prisma.suggestion.deleteMany({});
    await prisma.category.deleteMany({
      where: { slug: { startsWith: RUN } },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it.each<[string, Record<string, string>, boolean, unknown[]]>([
    ['an upload', {}, true, [expect.stringMatching(/^waiting:/)]],
    ['a pasted link', { imageUrl: PASTED }, false, [PASTED]],
    ['a removal', { imageUrl: '' }, false, []],
  ])(
    'suggests %s and changes nothing live',
    async (_w, fields, withFile, list) => {
      const before = await category();
      const onDisk = shopFiles();

      const { status, body } = await save(fields, {
        uploads: withFile ? [upload()] : [],
      });

      expect([status, body.code]).toEqual([202, 'SENT_FOR_APPROVAL']);
      expect((await picture()).list).toEqual(list);
      expect(await category()).toEqual(before);
      expect(shopFiles()).toEqual(onDisk);
    },
  );

  it('applies a new picture and the rename of the same save', async () => {
    await save(
      { name: json({ en: `${RUN} Renamed ${n}` }) },
      { uploads: [upload()] },
    );
    const rows = await waiting();
    expect(rows.map((row) => row.field)).toEqual(['images', 'name.en']);
    expect(new Set(rows.map((row) => row.groupId)).size).toBe(1);
    const shown = await card();
    expect(shown.pictures).toMatchObject({
      before: [{ key: old, change: 'removed' }],
      after: [{ change: 'added', needsAuth: true }],
    });
    expect(shown.lines.map((line) => line.label)).toEqual([
      'approvalImagesAdded',
      'approvalImagesRemoved',
    ]);

    expect((await approve(rows[0].id)).ok).toBe(true);

    const { imgUrl } = await category();
    expect(path.dirname(imgUrl!)).toBe(categoriesDir);
    expect(fs.existsSync(imgUrl!)).toBe(true);
    expect(fs.existsSync(old)).toBe(false);
  });

  it('removes the picture and its file on approval', async () => {
    await save({ imageUrl: '' });
    expect((await card()).warnings).toEqual([]);

    expect((await approve((await picture()).id)).ok).toBe(true);

    expect((await category()).imgUrl).toBeNull();
    expect(shopFiles()).toEqual([]);
  });

  it('keeps the picture on rejection and sweeps the upload away', async () => {
    const before = await category();
    await save({}, { uploads: [upload()] });

    await engine.rejectSuggestion((await picture()).id, decider(), 'Bad');
    await sweep();

    expect(await category()).toEqual(before);
    expect(waitingFiles()).toEqual([]);
  });

  it('replaces the same Helper’s waiting picture, then takes it back', async () => {
    await save({}, { uploads: [upload()] });
    const one = await picture();

    await save({ imagesBase: one.id }, { uploads: [upload()] });
    const two = await picture();
    await sweep();

    expect(two.id).not.toBe(one.id);
    expect(two.list).not.toEqual(one.list);
    // The new original and its preview only.
    expect(waitingFiles()).toHaveLength(2);

    // An old dialog is refused and keeps nothing.
    const stale = await save({ imagesBase: one.id }, { uploads: [upload()] });
    expect([stale.status, stale.body.code]).toEqual([
      409,
      'SUGGESTION_BLOCKED',
    ]);
    expect(waitingFiles()).toHaveLength(2);

    const back = await save({ imagesBase: two.id, imageUrl: old });
    expect(back.body.data.replaced).toEqual([two.id]);
    expect(await waiting()).toEqual([]);
  });

  it('tells a second Helper who holds it and saves nothing of theirs', async () => {
    await save({ imageUrl: '' });

    const { status, body } = await save(
      { name: json({ en: `${RUN} Bob ${n}` }) },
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

  it('keeps nothing of a refused save', async () => {
    const bad = await save(
      { name: json({ en: `${RUN} Bad ${n}` }) },
      { uploads: [upload('imageUrl', Buffer.from('not a picture'))] },
    );
    const local = await save({ imageUrl: path.join(categoriesDir, 'x.jpg') });
    const stray = await save({}, { uploads: [upload('logo')] });
    const parent = await save(
      { predecessorId: 'missing' },
      { uploads: [upload()] },
    );

    expect([bad.status, bad.body.code]).toEqual([400, 'SUGGESTION_INVALID']);
    expect(local.body.message).toBe('Picture not found');
    expect(stray.body.code).toBe('HELPER_NEEDS_APPROVAL');
    expect(parent.body.code).toBe('SUGGESTION_INVALID');
    expect(await waiting()).toEqual([]);
    expect(waitingFiles()).toEqual([]);
  });

  it('is outdated after an admin changes the picture', async () => {
    await save({}, { uploads: [upload()] });
    const { id } = await picture();
    await prisma.category.update({
      where: { id: categoryId },
      data: { imgUrl: PASTED },
    });

    expect(await approve(id)).toMatchObject({ ok: false, code: 'OUTDATED' });
    expect((await category()).imgUrl).toBe(PASTED);
  });

  describe('on a category that is not made yet', () => {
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
    const edit = (
      placeholder: string,
      fields: Record<string, string>,
      options?: Options,
    ) => send('PUT', { categoryId: placeholder }, fields, options);
    const parentsOf = async (id: string) =>
      (await rowOf(id)).parents.map((row) => row.action);

    beforeEach(async () => {
      await prisma.category.deleteMany({
        where: { slug: { startsWith: `${RUN}-new-` } },
      });
    });

    it.each(['one by one', 'in bulk'])(
      'suggests the category and its picture, approved %s',
      async (how) => {
        const onDisk = shopFiles();
        const { parent, child, placeholder } = await newOne();

        expect(await rowOf(child)).toMatchObject({
          action: 'category.images',
          itemId: placeholder,
          groupId: (await rowOf(parent)).groupId,
        });
        expect(await newCategories()).toEqual([]);
        expect(shopFiles()).toEqual(onDisk);
        const cards = (
          await view.approvalItemList(
            { userId: admin.userId, canDecide: true },
            'category',
            [placeholder],
          )
        ).items;
        const shown = cards.find((item) => item.id === child)!;
        expect(shown).toMatchObject({
          itemName: `${RUN} New ${n}`,
          parentIds: [parent],
          pictures: {
            before: [],
            after: [{ change: 'added', needsAuth: true }],
          },
        });
        expect(shown.group).toEqual(
          cards.find((item) => item.id === parent)!.group,
        );

        expect(await approve(child)).toMatchObject({
          ok: false,
          code: 'PARENT_NOT_APPROVED',
        });
        if (how === 'in bulk') {
          const results = await engine.approveSuggestions(
            [child, parent],
            decider(),
            { revalidator: { revalidate: async () => undefined } },
          );
          expect(results).toMatchObject([
            { outcome: { ok: true } },
            { outcome: { ok: true } },
          ]);
        } else {
          expect((await approve(parent)).ok).toBe(true);
          expect((await approve(child)).ok).toBe(true);
        }

        const [made] = await newCategories();
        expect(path.dirname(made.imgUrl!)).toBe(categoriesDir);
        expect(fs.existsSync(made.imgUrl!)).toBe(true);
        expect(await rowOf(child)).toMatchObject({
          itemId: made.id,
          oldValue: [],
          newValue: [made.imgUrl],
        });
      },
    );

    it.each(['rejecting', 'withdrawing'])(
      '%s the category closes the picture and frees its file',
      async (how) => {
        const { parent, child } = await newOne();

        if (how === 'rejecting') {
          await engine.rejectSuggestion(parent, decider(), 'No');
        } else {
          await engine.withdrawSuggestion(parent, ann.userId);
        }
        await sweep();

        expect(await waiting()).toEqual([]);
        expect((await rowOf(child)).status).toBe(
          how === 'rejecting' ? 'REJECTED' : 'WITHDRAWN',
        );
        expect(waitingFiles()).toEqual([]);
      },
    );

    it('adds, replaces and removes the one waiting picture', async () => {
      const { placeholder } = await newOne(false);
      expect(await waiting()).toHaveLength(1);

      const added = await edit(
        placeholder,
        { name: json({ en: `${RUN} New renamed ${n}` }) },
        { uploads: [upload()] },
      );
      expect(added.status).toBe(202);
      expect(added.body.data.placeholderIds).toEqual([placeholder]);
      const one = await picture();
      expect(await parentsOf(one.id)).toEqual(['category.create']);

      // Renaming alone keeps the picture under the new creation.
      await edit(placeholder, {
        name: json({ en: `${RUN} New again ${n}` }),
      });
      expect((await picture()).id).toBe(one.id);
      expect(await parentsOf(one.id)).toEqual(['category.create']);

      await edit(placeholder, { imagesBase: one.id }, { uploads: [upload()] });
      const two = await picture();
      expect(two.list).not.toEqual(one.list);

      const removed = await edit(placeholder, {
        imagesBase: two.id,
        imageUrl: '',
      });
      expect(removed.body.data.replaced).toEqual([two.id]);
      await sweep();

      expect(await waiting()).toMatchObject([{ action: 'category.create' }]);
      expect(waitingFiles()).toEqual([]);
      expect(await newCategories()).toEqual([]);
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

    it('keeps nothing when the file, name or link is refused', async () => {
      const bad = await create(
        {},
        { uploads: [upload('imageUrl', Buffer.from('not a picture'))] },
      );
      const taken = await create(
        { name: json({ en: `${RUN} Phones ${n}` }) },
        { uploads: [upload()] },
      );
      const local = await create({ imageUrl: old });

      expect([bad.status, taken.status, local.status]).toEqual([400, 400, 400]);
      expect(await waiting()).toEqual([]);
      expect(waitingFiles()).toEqual([]);
    });
  });

  it('leaves an admin’s save direct', async () => {
    const { status } = await save({ imageUrl: '' }, { who: admin });

    expect(status).toBe(200);
    expect((await category()).imgUrl).toBeNull();
    expect(await waiting()).toEqual([]);
  });
});
