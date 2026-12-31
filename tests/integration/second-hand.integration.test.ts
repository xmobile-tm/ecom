import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';

import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks, type RequestMethod } from 'node-mocks-http';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as Listings from '@/lib/secondHand/listings';
import type { SecondHandAdminItem } from '@/lib/secondHand/types';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import {
  createStaffPrincipal,
  type StaffPrincipal,
} from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;

const BOUNDARY = 'secondhandtestboundary';
const RUN = `sh${Date.now()}`;

function buildMultipart(
  fields: Record<string, string>,
  uploads: { field?: string; bytes: Buffer; filename?: string }[],
): Buffer {
  const parts: Buffer[] = [];
  const pushPart = (head: string, body: Buffer) => {
    parts.push(
      Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; ${head}`),
      Buffer.from('\r\n\r\n'),
      body,
      Buffer.from('\r\n'),
    );
  };
  Object.entries(fields).forEach(([name, value]) => {
    pushPart(`name="${name}"`, Buffer.from(value));
  });
  uploads.forEach((upload, idx) => {
    const field = upload.field ?? 'images';
    const filename = upload.filename ?? `photo-${idx}.jpg`;
    pushPart(
      `name="${field}"; filename="${filename}"\r\nContent-Type: image/jpeg`,
      upload.bytes,
    );
  });
  parts.push(Buffer.from(`--${BOUNDARY}--\r\n`));
  return Buffer.concat(parts);
}

describe('Second hand listings and API (integration)', () => {
  let prisma: PrismaClient;
  let listings: typeof Listings;
  let adminIndexHandler: Handler;
  let adminIdHandler: Handler;
  let adminStatusHandler: Handler;
  let publicCountHandler: Handler;

  let admin: StaffPrincipal;
  let helper: StaffPrincipal;
  let freeUser: StaffPrincipal;

  let rootDir: string;
  let productsDir: string;
  let compressedDir: string;
  let jpegA: Buffer;
  let jpegB: Buffer;
  let jpegC: Buffer;

  let appleBrandId: string;
  let samsungBrandId: string;
  let sonyBrandId: string;

  const createdIds: string[] = [];

  const sendMultipart = async (
    handler: Handler,
    method: 'POST' | 'PUT',
    url: string,
    query: Record<string, string>,
    fields: Record<string, string>,
    uploads: { field?: string; bytes: Buffer; filename?: string }[],
    who: StaffPrincipal = admin,
  ) => {
    const { req: mock, res } = createMocks({
      method,
      url,
      query,
      cookies: {},
      headers: {
        authorization: `Bearer ${who.accessToken}`,
        'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
      },
    });
    const req = Object.assign(Readable.from(buildMultipart(fields, uploads)), {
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
    return { status: res._getStatusCode(), body: raw ? JSON.parse(raw) : {} };
  };

  const sendJson = async (
    handler: Handler,
    method: RequestMethod,
    url: string,
    {
      query = {},
      body,
      who,
    }: {
      query?: Record<string, string>;
      body?: Record<string, unknown>;
      who?: StaffPrincipal;
    } = {},
  ) => {
    const { req, res } = createMocks({
      method,
      url,
      query,
      body,
      cookies: {},
      headers: who ? { authorization: `Bearer ${who.accessToken}` } : {},
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    const raw = res._getData() as string;
    return {
      status: res._getStatusCode(),
      headers: res._getHeaders(),
      body: raw ? JSON.parse(raw) : {},
    };
  };

  const validPhoneInput = (
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    device: 'PHONE',
    brandId: appleBrandId,
    model: 'iPhone 15 Pro',
    color: 'Natural Titanium',
    priceTmt: 18500,
    condition: 'EXCELLENT',
    repaired: 'never',
    waterDamage: 'none',
    defects: ['bodyScratches'],
    included: ['box', 'cable'],
    note: 'Clean phone',
    details: {
      storageGb: 256,
      ramGb: 8,
      batteryHealth: 92,
      screen: 'original',
      battery: 'original',
      biometrics: 'works',
      cameras: 'works',
      sim: 'simEsim',
    },
    warrantyDays: 30,
    accountRemoved: true,
    imei: '356789012345678',
    seller: 'XMOBILE',
    sellerName: null as string | null,
    sellerPhone: null as string | null,
    sellerCity: null as string | null,
    sellerAgreed: false,
    ...overrides,
  });

  const validPrivatePhoneInput = (overrides: Record<string, unknown> = {}) =>
    validPhoneInput({
      seller: 'PRIVATE',
      warrantyDays: null,
      sellerName: 'Merdan Geldiyev',
      sellerPhone: '+99361234567',
      sellerCity: 'Ashgabat',
      sellerAgreed: true,
      ...overrides,
    });

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'second-hand-int-'));
    productsDir = path.join(rootDir, 'products');
    compressedDir = path.join(rootDir, 'compressed');
    fs.mkdirSync(productsDir, { recursive: true });
    vi.stubEnv('PRODUCT_IMAGES_DIR', productsDir);
    vi.stubEnv('COMPRESSED_PRODUCT_IMAGES_DIR', compressedDir);

    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();

    listings = await import('@/lib/secondHand/listings');
    adminIndexHandler = (
      await import('@/pages/api/admin/second-hand/index.page')
    ).default as Handler;
    adminIdHandler = (
      await import('@/pages/api/admin/second-hand/[id]/index.page')
    ).default as Handler;
    adminStatusHandler = (
      await import('@/pages/api/admin/second-hand/[id]/status.page')
    ).default as Handler;
    publicCountHandler = (await import('@/pages/api/second-hand/count.page'))
      .default as Handler;

    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    freeUser = await createStaffPrincipal(prisma, UserRole.FREE);

    appleBrandId = (
      await prisma.brand.create({ data: { name: `${RUN} Apple` } })
    ).id;
    samsungBrandId = (
      await prisma.brand.create({ data: { name: `${RUN} Samsung` } })
    ).id;
    sonyBrandId = (await prisma.brand.create({ data: { name: `${RUN} Sony` } }))
      .id;

    jpegA = await sharp({
      create: { width: 300, height: 200, channels: 3, background: '#112233' },
    })
      .jpeg()
      .toBuffer();
    jpegB = await sharp({
      create: { width: 300, height: 200, channels: 3, background: '#334455' },
    })
      .jpeg()
      .toBuffer();
    jpegC = await sharp({
      create: { width: 300, height: 200, channels: 3, background: '#556677' },
    })
      .jpeg()
      .toBuffer();
  }, 180_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await prisma.secondHandListing
      .deleteMany({ where: { id: { in: createdIds } } })
      .catch(() => {});
    await prisma.brand
      .deleteMany({
        where: { id: { in: [appleBrandId, samsungBrandId, sonyBrandId] } },
      })
      .catch(() => {});
    await prisma.user
      .deleteMany({
        where: { id: { in: [admin.userId, helper.userId, freeUser.userId] } },
      })
      .catch(() => {});
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  it('creates a listing with photos, makes it visible, and never leaks imei/ownerId/id publicly', async () => {
    const imei = '356789012345678';
    const created = await sendMultipart(
      adminIndexHandler,
      'POST',
      '/api/admin/second-hand',
      {},
      {
        data: JSON.stringify(validPhoneInput({ imei })),
        order: JSON.stringify(['file:0', 'file:1']),
      },
      [{ bytes: jpegA }, { bytes: jpegB }],
    );

    expect(created.status).toBe(201);
    expect(created.body.success).toBe(true);
    const adminItem = created.body.data as SecondHandAdminItem;
    createdIds.push(adminItem.id);

    expect(adminItem.status).toBe('ACTIVE');
    expect(adminItem.expiresAt).toBeNull();
    expect(adminItem.isExpired).toBe(false);
    expect(adminItem.imei).toBe(imei);
    expect(adminItem.imgUrls).toHaveLength(2);
    expect(adminItem.imgUrl).toBe(adminItem.imgUrls[0]);
    adminItem.imgUrls.forEach((name) => {
      expect(name).not.toContain('/');
      expect(name).not.toContain('\\');
      expect(fs.existsSync(path.join(productsDir, name))).toBe(true);
    });
    expect(adminItem.slug).toMatch(/-[0-9a-f]{6}$/);

    // Visible in public list, detail, brands, sitemap, and count API.
    const visible = await listings.listVisible({
      brandId: appleBrandId,
      sort: 'newest',
      page: 1,
    });
    expect(visible.total).toBe(1);
    expect(visible.items[0].slug).toBe(adminItem.slug);
    expect(visible.items[0].storageGb).toBe(256);
    expect(visible.items[0].batteryHealth).toBe(92);

    const cardJson = JSON.stringify(visible.items[0]);
    expect(cardJson).not.toContain(imei);
    expect(cardJson).not.toContain(admin.userId);
    expect(cardJson).not.toContain(adminItem.id);
    expect(cardJson).not.toContain('"imei"');
    expect(cardJson).not.toContain('"ownerId"');
    expect(cardJson).not.toContain('"ownerName"');
    expect(cardJson).not.toContain('"id"');

    const item = await listings.getVisibleBySlug(adminItem.slug);
    expect(item).not.toBeNull();
    expect(item?.imgUrls).toEqual(adminItem.imgUrls);

    const itemJson = JSON.stringify(item);
    expect(itemJson).not.toContain(imei);
    expect(itemJson).not.toContain(admin.userId);
    expect(itemJson).not.toContain(adminItem.id);
    expect(itemJson).not.toContain('"imei"');
    expect(itemJson).not.toContain('"ownerId"');
    expect(itemJson).not.toContain('"ownerName"');
    expect(itemJson).not.toContain('"id"');

    const brands = await listings.listBrandsInUse();
    expect(brands.map((b) => b.id)).toContain(appleBrandId);

    const sitemap = await listings.listForSitemap();
    expect(sitemap.map((s) => s.slug)).toContain(adminItem.slug);

    const countRes = await sendJson(
      publicCountHandler,
      'GET',
      '/api/second-hand/count',
    );
    expect(countRes.status).toBe(200);
    expect(countRes.headers['cache-control']).toBe('public, max-age=60');
    expect(countRes.body.data.count).toBeGreaterThanOrEqual(1);

    const badCountMethod = await sendJson(
      publicCountHandler,
      'POST',
      '/api/second-hand/count',
    );
    expect(badCountMethod.status).toBe(405);
  });

  it('expires PRIVATE ads after 30 days, renews them, and hides sold contact details', async () => {
    const created = await sendMultipart(
      adminIndexHandler,
      'POST',
      '/api/admin/second-hand',
      {},
      {
        data: JSON.stringify(
          validPrivatePhoneInput({
            model: 'Galaxy S24',
            brandId: samsungBrandId,
          }),
        ),
        order: JSON.stringify(['file:0']),
      },
      [{ bytes: jpegA }],
    );
    expect(created.status).toBe(201);
    const ad = created.body.data as SecondHandAdminItem;
    createdIds.push(ad.id);

    expect(ad.expiresAt).not.toBeNull();
    const diffDays =
      (new Date(ad.expiresAt!).getTime() - Date.now()) / (24 * 60 * 60 * 1000);
    expect(diffDays).toBeGreaterThan(29);
    expect(diffDays).toBeLessThanOrEqual(30.1);

    // Expire it by moving expiresAt into the past.
    await prisma.secondHandListing.update({
      where: { id: ad.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    expect(await listings.getVisibleBySlug(ad.slug)).toBeNull();
    const visibleAfterExpire = await listings.listVisible({
      brandId: samsungBrandId,
      sort: 'newest',
      page: 1,
    });
    expect(visibleAfterExpire.items.map((i) => i.slug)).not.toContain(ad.slug);

    // Admin ACTIVE excludes expired; Admin EXPIRED includes it.
    const adminActive = await sendJson(
      adminIndexHandler,
      'GET',
      '/api/admin/second-hand',
      { query: { status: 'ACTIVE' }, who: admin },
    );
    expect(adminActive.status).toBe(200);
    expect(
      adminActive.body.data.items.map((i: SecondHandAdminItem) => i.id),
    ).not.toContain(ad.id);

    const adminExpired = await sendJson(
      adminIndexHandler,
      'GET',
      '/api/admin/second-hand',
      { query: { status: 'EXPIRED' }, who: admin },
    );
    expect(adminExpired.status).toBe(200);
    const foundExpired = adminExpired.body.data.items.find(
      (i: SecondHandAdminItem) => i.id === ad.id,
    );
    expect(foundExpired).toBeDefined();
    expect(foundExpired.isExpired).toBe(true);

    // Renew brings it back.
    const renewed = await sendJson(
      adminStatusHandler,
      'PATCH',
      `/api/admin/second-hand/${ad.id}/status`,
      { query: { id: ad.id }, body: { action: 'renew' }, who: admin },
    );
    expect(renewed.status).toBe(200);
    expect(renewed.body.data.isExpired).toBe(false);
    expect(await listings.getVisibleBySlug(ad.slug)).not.toBeNull();

    // Mark as sold: hidden from list, still opens by slug without seller name and phone.
    const sold = await sendJson(
      adminStatusHandler,
      'PATCH',
      `/api/admin/second-hand/${ad.id}/status`,
      { query: { id: ad.id }, body: { action: 'sold' }, who: admin },
    );
    expect(sold.status).toBe(200);
    expect(sold.body.data.status).toBe('SOLD');

    const visibleAfterSold = await listings.listVisible({
      brandId: samsungBrandId,
      sort: 'newest',
      page: 1,
    });
    expect(visibleAfterSold.items.map((i) => i.slug)).not.toContain(ad.slug);

    const soldPublic = await listings.getVisibleBySlug(ad.slug);
    expect(soldPublic).not.toBeNull();
    expect(soldPublic?.isSold).toBe(true);
    expect(soldPublic?.sellerName).toBeNull();
    expect(soldPublic?.sellerPhone).toBeNull();
    const soldPublicJson = JSON.stringify(soldPublic);
    expect(soldPublicJson).not.toContain('Merdan Geldiyev');
    expect(soldPublicJson).not.toContain('+99361234567');

    // Renew on a SOLD private ad -> 400.
    const badRenew = await sendJson(
      adminStatusHandler,
      'PATCH',
      `/api/admin/second-hand/${ad.id}/status`,
      { query: { id: ad.id }, body: { action: 'renew' }, who: admin },
    );
    expect(badRenew.status).toBe(400);

    // Bad action -> 400.
    const badAction = await sendJson(
      adminStatusHandler,
      'PATCH',
      `/api/admin/second-hand/${ad.id}/status`,
      { query: { id: ad.id }, body: { action: 'invalid' }, who: admin },
    );
    expect(badAction.status).toBe(400);

    // Sold > 30 days ago -> no longer opens by slug.
    await prisma.secondHandListing.update({
      where: { id: ad.id },
      data: { soldAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) },
    });
    expect(await listings.getVisibleBySlug(ad.slug)).toBeNull();

    // Activate brings it back with a fresh expiresAt.
    const activated = await sendJson(
      adminStatusHandler,
      'PATCH',
      `/api/admin/second-hand/${ad.id}/status`,
      { query: { id: ad.id }, body: { action: 'activate' }, who: admin },
    );
    expect(activated.status).toBe(200);
    expect(activated.body.data.status).toBe('ACTIVE');
    expect(activated.body.data.isSold).toBe(false);
    expect(await listings.getVisibleBySlug(ad.slug)).not.toBeNull();

    // Renew on an XMOBILE ad -> 400.
    const xmobileId = createdIds[0];
    const xmobileRenew = await sendJson(
      adminStatusHandler,
      'PATCH',
      `/api/admin/second-hand/${xmobileId}/status`,
      { query: { id: xmobileId }, body: { action: 'renew' }, who: admin },
    );
    expect(xmobileRenew.status).toBe(400);
  });

  it('edits photos (reorder, remove, add), deletes removed files, refuses foreign basenames, and soft-deletes keeping files', async () => {
    const firstRes = await sendMultipart(
      adminIndexHandler,
      'POST',
      '/api/admin/second-hand',
      {},
      {
        data: JSON.stringify(validPhoneInput({ model: 'Edit Target' })),
        order: JSON.stringify(['file:0', 'file:1']),
      },
      [{ bytes: jpegA }, { bytes: jpegB }],
    );
    expect(firstRes.status).toBe(201);
    const target = firstRes.body.data as SecondHandAdminItem;
    createdIds.push(target.id);
    const [photo0, photo1] = target.imgUrls;

    const otherRes = await sendMultipart(
      adminIndexHandler,
      'POST',
      '/api/admin/second-hand',
      {},
      {
        data: JSON.stringify(validPhoneInput({ model: 'Other Ad' })),
        order: JSON.stringify(['file:0']),
      },
      [{ bytes: jpegC }],
    );
    expect(otherRes.status).toBe(201);
    const other = otherRes.body.data as SecondHandAdminItem;
    createdIds.push(other.id);
    const otherPhoto = other.imgUrls[0];

    // Refuses another listing's photo basename and writes nothing new.
    const filesBefore = fs.readdirSync(productsDir).sort();
    const hijack = await sendMultipart(
      adminIdHandler,
      'PUT',
      `/api/admin/second-hand/${target.id}`,
      { id: target.id },
      {
        data: JSON.stringify(validPhoneInput({ model: 'Hijacked' })),
        order: JSON.stringify([otherPhoto, 'file:0']),
      },
      [{ bytes: jpegC }],
    );
    expect(hijack.status).toBe(400);
    expect(hijack.body.message).toBe('secondHandErrPhotos');
    expect(fs.readdirSync(productsDir).sort()).toEqual(filesBefore);

    // Bad image bytes refused and cleans up any earlier uploads in the same request.
    const badImg = await sendMultipart(
      adminIdHandler,
      'PUT',
      `/api/admin/second-hand/${target.id}`,
      { id: target.id },
      {
        data: JSON.stringify(validPhoneInput({ model: 'Bad Img' })),
        order: JSON.stringify(['file:0', 'file:1']),
      },
      [{ bytes: jpegC }, { bytes: Buffer.from('not an image') }],
    );
    expect(badImg.status).toBe(400);
    expect(badImg.body.message).toBe('secondHandErrPhotos');
    expect(fs.readdirSync(productsDir).sort()).toEqual(filesBefore);

    // Unknown brandId -> 400 secondHandErrFields and stores no image.
    const badBrand = await sendMultipart(
      adminIndexHandler,
      'POST',
      '/api/admin/second-hand',
      {},
      {
        data: JSON.stringify(
          validPhoneInput({ brandId: '00000000-0000-4000-8000-000000000999' }),
        ),
        order: JSON.stringify(['file:0']),
      },
      [{ bytes: jpegC }],
    );
    expect(badBrand.status).toBe(400);
    expect(badBrand.body.message).toBe('secondHandErrFields');
    expect(fs.readdirSync(productsDir).sort()).toEqual(filesBefore);

    // Edit: remove photo0, keep photo1 first, add new photo second.
    const edited = await sendMultipart(
      adminIdHandler,
      'PUT',
      `/api/admin/second-hand/${target.id}`,
      { id: target.id },
      {
        data: JSON.stringify(
          validPhoneInput({ model: 'Edit Target Updated', priceTmt: 19900 }),
        ),
        order: JSON.stringify([photo1, 'file:0']),
      },
      [{ bytes: jpegC }],
    );
    expect(edited.status).toBe(200);
    const updated = edited.body.data as SecondHandAdminItem;
    expect(updated.slug).toBe(target.slug);
    expect(updated.priceTmt).toBe(19900);
    expect(updated.imgUrls).toHaveLength(2);
    expect(updated.imgUrls[0]).toBe(photo1);
    const addedPhoto = updated.imgUrls[1];
    expect(addedPhoto).not.toBe(photo0);
    expect(addedPhoto).not.toBe(photo1);

    // Removed file (and compressed copies) deleted; kept and added files exist.
    expect(fs.existsSync(path.join(productsDir, photo0))).toBe(false);
    expect(fs.existsSync(path.join(compressedDir, 'bad', photo0))).toBe(false);
    expect(fs.existsSync(path.join(compressedDir, 'good', photo0))).toBe(false);
    expect(fs.existsSync(path.join(productsDir, photo1))).toBe(true);
    expect(fs.existsSync(path.join(productsDir, addedPhoto))).toBe(true);

    // Soft delete keeps files on disk and makes subsequent operations return 404.
    const del = await sendJson(
      adminIdHandler,
      'DELETE',
      `/api/admin/second-hand/${target.id}`,
      { query: { id: target.id }, who: admin },
    );
    expect(del.status).toBe(200);
    expect(fs.existsSync(path.join(productsDir, photo1))).toBe(true);
    expect(fs.existsSync(path.join(productsDir, addedPhoto))).toBe(true);
    expect(await listings.getVisibleBySlug(target.slug)).toBeNull();

    const delAgain = await sendJson(
      adminIdHandler,
      'DELETE',
      `/api/admin/second-hand/${target.id}`,
      { query: { id: target.id }, who: admin },
    );
    expect(delAgain.status).toBe(404);

    const statusDeleted = await sendJson(
      adminStatusHandler,
      'PATCH',
      `/api/admin/second-hand/${target.id}/status`,
      { query: { id: target.id }, body: { action: 'sold' }, who: admin },
    );
    expect(statusDeleted.status).toBe(404);

    const putDeleted = await sendMultipart(
      adminIdHandler,
      'PUT',
      `/api/admin/second-hand/${target.id}`,
      { id: target.id },
      {
        data: JSON.stringify(validPhoneInput()),
        order: JSON.stringify([photo1]),
      },
      [],
    );
    expect(putDeleted.status).toBe(404);
  });

  it('refuses HELPER and FREE with 403 on every method and changes nothing', async () => {
    const existingId = createdIds[0];
    const snapshot = () =>
      prisma.secondHandListing.findMany({ orderBy: { id: 'asc' } });
    const before = await snapshot();

    const methods: RequestMethod[] = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];
    const routes: {
      handler: Handler;
      url: string;
      query: Record<string, string>;
    }[] = [
      { handler: adminIndexHandler, url: '/api/admin/second-hand', query: {} },
      {
        handler: adminIdHandler,
        url: `/api/admin/second-hand/${existingId}`,
        query: { id: existingId },
      },
      {
        handler: adminStatusHandler,
        url: `/api/admin/second-hand/${existingId}/status`,
        query: { id: existingId },
      },
    ];

    for (const who of [helper, freeUser]) {
      for (const route of routes) {
        for (const method of methods) {
          const res = await sendJson(route.handler, method, route.url, {
            query: route.query,
            body: { action: 'sold' },
            who,
          });
          expect({ url: route.url, method, status: res.status }).toEqual({
            url: route.url,
            method,
            status: 403,
          });
          expect(res.body.code).toBeUndefined();
        }
      }
    }

    // Wrong methods for ADMIN -> 405.
    expect(
      (
        await sendJson(adminIndexHandler, 'DELETE', '/api/admin/second-hand', {
          who: admin,
        })
      ).status,
    ).toBe(405);
    expect(
      (
        await sendJson(
          adminIdHandler,
          'GET',
          `/api/admin/second-hand/${existingId}`,
          { query: { id: existingId }, who: admin },
        )
      ).status,
    ).toBe(405);
    expect(
      (
        await sendJson(
          adminStatusHandler,
          'POST',
          `/api/admin/second-hand/${existingId}/status`,
          { query: { id: existingId }, body: { action: 'sold' }, who: admin },
        )
      ).status,
    ).toBe(405);

    expect(await snapshot()).toEqual(before);
  });

  it('supports every public search filter and sort order', async () => {
    const createAd = async (data: Record<string, unknown>) => {
      const res = await sendMultipart(
        adminIndexHandler,
        'POST',
        '/api/admin/second-hand',
        {},
        {
          data: JSON.stringify(data),
          order: JSON.stringify(['file:0']),
        },
        [{ bytes: jpegA }],
      );
      expect(res.status).toBe(201);
      const item = res.body.data as SecondHandAdminItem;
      createdIds.push(item.id);
      return item;
    };

    const consoleAd = await createAd({
      device: 'CONSOLE',
      brandId: sonyBrandId,
      model: `${RUN} PS5 Slim`,
      color: 'White',
      priceTmt: 8200,
      condition: 'LIKE_NEW',
      repaired: 'never',
      waterDamage: 'none',
      defects: [],
      included: ['box', 'cable'],
      note: null,
      details: {
        edition: 'disc',
        storageGb: 1000,
        controllers: 2,
        onlineBan: 'notBanned',
      },
      warrantyDays: 60,
      accountRemoved: true,
      imei: null,
      seller: 'XMOBILE',
      sellerName: null,
      sellerPhone: null,
      sellerCity: null,
      sellerAgreed: false,
    });

    const watchAd = await createAd({
      device: 'WATCH',
      brandId: appleBrandId,
      model: `${RUN} Watch Ultra`,
      color: 'Orange',
      priceTmt: 4500,
      condition: 'FAIR',
      repaired: 'repaired',
      waterDamage: 'none',
      defects: ['dents'],
      included: ['charger'],
      note: null,
      details: {
        caseSizeMm: 49,
        screen: 'original',
        batteryHealth: 88,
      },
      warrantyDays: null,
      accountRemoved: true,
      imei: null,
      seller: 'PRIVATE',
      sellerName: 'Aman',
      sellerPhone: '+99362111222',
      sellerCity: 'Mary',
      sellerAgreed: true,
    });

    const expensiveConsole = await createAd({
      device: 'CONSOLE',
      brandId: sonyBrandId,
      model: `${RUN} PS5 Pro`,
      color: 'White',
      priceTmt: 14900,
      condition: 'GOOD',
      repaired: 'never',
      waterDamage: 'none',
      defects: [],
      included: ['box'],
      note: null,
      details: {
        edition: 'digital',
        storageGb: 2000,
        controllers: 1,
        onlineBan: 'notBanned',
      },
      warrantyDays: 30,
      accountRemoved: true,
      imei: null,
      seller: 'XMOBILE',
      sellerName: null,
      sellerPhone: null,
      sellerCity: null,
      sellerAgreed: false,
    });

    // device filter
    const consoles = await listings.listVisible({
      device: 'CONSOLE',
      brandId: sonyBrandId,
      sort: 'newest',
      page: 1,
    });
    expect(consoles.items.map((i) => i.slug)).toEqual([
      expensiveConsole.slug,
      consoleAd.slug,
    ]);

    // condition filter
    const fair = await listings.listVisible({
      device: 'WATCH',
      brandId: appleBrandId,
      condition: 'FAIR',
      sort: 'newest',
      page: 1,
    });
    expect(fair.items.map((i) => i.slug)).toEqual([watchAd.slug]);

    // seller filter
    const privateWatches = await listings.listVisible({
      device: 'WATCH',
      brandId: appleBrandId,
      seller: 'PRIVATE',
      sort: 'newest',
      page: 1,
    });
    expect(privateWatches.items.map((i) => i.slug)).toEqual([watchAd.slug]);

    const xmobileWatches = await listings.listVisible({
      device: 'WATCH',
      brandId: appleBrandId,
      seller: 'XMOBILE',
      sort: 'newest',
      page: 1,
    });
    expect(xmobileWatches.items).toEqual([]);

    // minPrice / maxPrice filter
    const midPrice = await listings.listVisible({
      brandId: sonyBrandId,
      minPrice: 8000,
      maxPrice: 10000,
      sort: 'newest',
      page: 1,
    });
    expect(midPrice.items.map((i) => i.slug)).toEqual([consoleAd.slug]);

    // sort cheap & expensive
    const cheap = await listings.listVisible({
      brandId: sonyBrandId,
      sort: 'cheap',
      page: 1,
    });
    expect(cheap.items.map((i) => i.slug)).toEqual([
      consoleAd.slug,
      expensiveConsole.slug,
    ]);

    const expensive = await listings.listVisible({
      brandId: sonyBrandId,
      sort: 'expensive',
      page: 1,
    });
    expect(expensive.items.map((i) => i.slug)).toEqual([
      expensiveConsole.slug,
      consoleAd.slug,
    ]);
  });

  it('returns 409 conflict and cleans up new files when a second edit keeps a photo removed by the first', async () => {
    const created = await sendMultipart(
      adminIndexHandler,
      'POST',
      '/api/admin/second-hand',
      {},
      {
        data: JSON.stringify(validPhoneInput({ model: 'Conflict Target' })),
        order: JSON.stringify(['file:0', 'file:1']),
      },
      [{ bytes: jpegA }, { bytes: jpegB }],
    );
    expect(created.status).toBe(201);
    const ad = created.body.data as SecondHandAdminItem;
    createdIds.push(ad.id);
    const [photo0, photo1] = ad.imgUrls;

    // Start edit 2 (keeping photo0 and adding jpegC) and pause its stream
    // right after the handler has read the initial imgUrls and entered multiparty.
    const stream2 = new PassThrough();
    let streamReady!: () => void;
    const readyPromise = new Promise<void>((resolve) => {
      streamReady = resolve;
    });
    stream2.on('newListener', (event) => {
      if (event === 'data') streamReady();
    });

    const { req: mock2, res: res2 } = createMocks({
      method: 'PUT',
      url: `/api/admin/second-hand/${ad.id}`,
      query: { id: ad.id },
      cookies: {},
      headers: {
        authorization: `Bearer ${admin.accessToken}`,
        'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
      },
    });
    const req2 = Object.assign(stream2, {
      url: mock2.url,
      method: 'PUT',
      headers: mock2.headers,
      query: mock2.query,
      cookies: {},
    });

    const edit2Promise = adminIdHandler(
      req2 as unknown as NextApiRequest,
      res2 as unknown as NextApiResponse,
    );
    await readyPromise;

    // Edit 1 removes photo0 and keeps only photo1.
    const edit1 = await sendMultipart(
      adminIdHandler,
      'PUT',
      `/api/admin/second-hand/${ad.id}`,
      { id: ad.id },
      {
        data: JSON.stringify(validPhoneInput({ model: 'Edit 1 Winner' })),
        order: JSON.stringify([photo1]),
      },
      [],
    );
    expect(edit1.status).toBe(200);
    expect(fs.existsSync(path.join(productsDir, photo0))).toBe(false);

    const listDir = (dir: string) =>
      fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
    const productsAfterEdit1 = listDir(productsDir);
    const badAfterEdit1 = listDir(path.join(compressedDir, 'bad'));
    const goodAfterEdit1 = listDir(path.join(compressedDir, 'good'));

    // Release edit 2's body; it stores jpegC, then hits the row lock and must 409.
    stream2.end(
      buildMultipart(
        {
          data: JSON.stringify(validPhoneInput({ model: 'Edit 2 Stale' })),
          order: JSON.stringify([photo0, 'file:0']),
        },
        [{ bytes: jpegC }],
      ),
    );
    await edit2Promise;

    const edit2Body = JSON.parse(res2._getData() as string);
    expect(res2._getStatusCode()).toBe(409);
    expect(edit2Body).toEqual({ success: false, message: 'conflict' });

    // Newly stored files from the 409 edit must be completely removed.
    expect(listDir(productsDir)).toEqual(productsAfterEdit1);
    expect(listDir(path.join(compressedDir, 'bad'))).toEqual(badAfterEdit1);
    expect(listDir(path.join(compressedDir, 'good'))).toEqual(goodAfterEdit1);

    const row = await prisma.secondHandListing.findUniqueOrThrow({
      where: { id: ad.id },
    });
    expect(row.model).toBe('Edit 1 Winner');
    expect(row.imgUrls.map((p) => path.basename(p))).toEqual([photo1]);
  });

  it('serializes two concurrent edits so disk files match the final row exactly', async () => {
    const listDir = (dir: string) =>
      fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
    const baselineProducts = new Set(listDir(productsDir));
    const baselineBad = new Set(listDir(path.join(compressedDir, 'bad')));
    const baselineGood = new Set(listDir(path.join(compressedDir, 'good')));

    const created = await sendMultipart(
      adminIndexHandler,
      'POST',
      '/api/admin/second-hand',
      {},
      {
        data: JSON.stringify(validPhoneInput({ model: 'Race Target' })),
        order: JSON.stringify(['file:0']),
      },
      [{ bytes: jpegA }],
    );
    expect(created.status).toBe(201);
    const ad = created.body.data as SecondHandAdminItem;
    createdIds.push(ad.id);

    // Two concurrent edits each replacing the photo with a new upload.
    const [resA, resB] = await Promise.all([
      sendMultipart(
        adminIdHandler,
        'PUT',
        `/api/admin/second-hand/${ad.id}`,
        { id: ad.id },
        {
          data: JSON.stringify(
            validPhoneInput({ model: 'Race A', priceTmt: 11111 }),
          ),
          order: JSON.stringify(['file:0']),
        },
        [{ bytes: jpegB }],
      ),
      sendMultipart(
        adminIdHandler,
        'PUT',
        `/api/admin/second-hand/${ad.id}`,
        { id: ad.id },
        {
          data: JSON.stringify(
            validPhoneInput({ model: 'Race B', priceTmt: 22222 }),
          ),
          order: JSON.stringify(['file:0']),
        },
        [{ bytes: jpegC }],
      ),
    ]);

    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);

    const finalRow = await prisma.secondHandListing.findUniqueOrThrow({
      where: { id: ad.id },
    });
    const finalBasenames = finalRow.imgUrls.map((p) => path.basename(p)).sort();
    expect(finalBasenames).toHaveLength(1);

    const addedProducts = listDir(productsDir).filter(
      (f) => !baselineProducts.has(f),
    );
    const addedBad = listDir(path.join(compressedDir, 'bad')).filter(
      (f) => !baselineBad.has(f),
    );
    const addedGood = listDir(path.join(compressedDir, 'good')).filter(
      (f) => !baselineGood.has(f),
    );

    expect(addedProducts).toEqual(finalBasenames);
    expect(addedBad).toEqual(finalBasenames);
    expect(addedGood).toEqual(finalBasenames);

    // Concurrent seller switch to PRIVATE + activate keeps expiresAt consistent with seller.
    await sendJson(
      adminStatusHandler,
      'PATCH',
      `/api/admin/second-hand/${ad.id}/status`,
      { query: { id: ad.id }, body: { action: 'sold' }, who: admin },
    );

    const [switchRes, activateRes] = await Promise.all([
      sendMultipart(
        adminIdHandler,
        'PUT',
        `/api/admin/second-hand/${ad.id}`,
        { id: ad.id },
        {
          data: JSON.stringify(validPrivatePhoneInput({ model: 'Race Priv' })),
          order: JSON.stringify(finalBasenames),
        },
        [],
      ),
      sendJson(
        adminStatusHandler,
        'PATCH',
        `/api/admin/second-hand/${ad.id}/status`,
        { query: { id: ad.id }, body: { action: 'activate' }, who: admin },
      ),
    ]);

    expect(switchRes.status).toBe(200);
    expect(activateRes.status).toBe(200);

    const afterStatusRace = await prisma.secondHandListing.findUniqueOrThrow({
      where: { id: ad.id },
    });
    expect(afterStatusRace.seller).toBe('PRIVATE');
    expect(afterStatusRace.status).toBe('ACTIVE');
    expect(afterStatusRace.expiresAt).not.toBeNull();
  });
});
