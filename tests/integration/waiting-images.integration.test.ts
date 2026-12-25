import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, SuggestionStatus, UserRole } from '@prisma/client';
import { createMocks, RequestMethod } from 'node-mocks-http';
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

import type * as Store from '@/lib/suggestions/waitingImages';
import type * as Job from '../../scripts/batch-runner/jobs/suggestions-cleanup';

import { createStaffPrincipal, StaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('Pictures waiting for approval (integration)', () => {
  let prisma: PrismaClient;
  let store: typeof Store;
  let job: typeof Job;
  let root: string;
  let area: string;
  let helper: StaffPrincipal;
  let other: StaffPrincipal;
  let admin: StaffPrincipal;
  let boss: StaffPrincipal;
  let buyer: StaffPrincipal;

  const run = async (
    handler: Handler,
    options: Parameters<typeof createMocks>[0],
  ) => {
    const { req, res } = createMocks(options);
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    return {
      status: res._getStatusCode(),
      header: (name: string) => res.getHeader(name),
      data: res._getData() as unknown,
    };
  };

  const view = async (
    who: StaffPrincipal | null,
    query: Record<string, string>,
    method: RequestMethod = 'GET',
    cookies: Record<string, string> = {},
  ) =>
    run((await import('@/pages/api/approvals/image.page')).default, {
      method,
      url: '/api/approvals/image',
      query,
      cookies,
      headers: who ? { authorization: `Bearer ${who.accessToken}` } : {},
    });

  const picture = () =>
    sharp({
      create: { width: 900, height: 600, channels: 3, background: '#c00' },
    })
      .jpeg()
      .toBuffer();

  beforeAll(async () => {
    await prepareIntegrationWorker();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'waiting-int-'));
    area = path.join(root, 'waiting-images');
    vi.stubEnv('WAITING_IMAGES_DIR', area);
    // The other image folders, so that their routes have something to guard.
    ['PRODUCT', 'CATEGORY', 'BANNER', 'COMPRESSED_PRODUCT'].forEach((name) => {
      const dir = path.join(root, name.toLowerCase());
      fs.mkdirSync(dir);
      vi.stubEnv(`${name}_IMAGES_DIR`, dir);
    });
    prisma = new PrismaClient();
    store = await import('@/lib/suggestions/waitingImages');
    job = await import('../../scripts/batch-runner/jobs/suggestions-cleanup');
    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    other = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    boss = await createStaffPrincipal(prisma, UserRole.SUPERUSER);
    buyer = await createStaffPrincipal(prisma, UserRole.FREE);
  });

  afterAll(async () => {
    await prisma.suggestion.deleteMany();
    await prisma.user.deleteMany({
      where: {
        id: {
          in: [helper, other, admin, boss, buyer].map((who) => who.userId),
        },
      },
    });
    await prisma.$disconnect();
    fs.rmSync(root, { recursive: true, force: true });
    teardownIntegrationWorker();
  });

  beforeEach(async () => {
    await prisma.suggestion.deleteMany();
    fs.rmSync(area, { recursive: true, force: true });
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  describe('opening one', () => {
    let ref: string;

    beforeEach(async () => {
      ref = await store.saveWaitingImage(helper.userId, await picture());
    });

    it('refuses guests, even with a refresh cookie alone', async () => {
      const { generateTokens } = await import('@/pages/api/utils/tokenUtils');
      const { refreshToken } = generateTokens(helper.userId, UserRole.HELPER);
      const { AUTH_REFRESH_COOKIE_NAME } = await import(
        '@/pages/lib/constants'
      );

      expect((await view(null, { ref })).status).toBe(401);
      expect(
        (
          await view(null, { ref }, 'GET', {
            [AUTH_REFRESH_COOKIE_NAME]: refreshToken,
          })
        ).status,
      ).toBe(401);
    });

    it('refuses a customer and another Helper', async () => {
      const asBuyer = await view(buyer, { ref });
      const asOther = await view(other, { ref });

      expect(asBuyer.status).toBe(401);
      expect(asOther.status).toBe(404);
      expect(asOther.header('Cache-Control')).toBe('private, no-store');
    });

    it('serves it to its Helper, an Admin and a Superuser', async () => {
      const bytes = fs.readFileSync(
        path.join(area, ref.slice('waiting:'.length)),
      );
      const answers = await Promise.all(
        [helper, admin, boss].map((who) => view(who, { ref })),
      );

      answers.forEach((answer) => {
        expect(answer.status).toBe(200);
        expect(answer.data).toEqual(bytes);
        expect(answer.header('Content-Type')).toBe('image/jpeg');
        expect(answer.header('Cache-Control')).toBe('private, max-age=3600');
        expect(answer.header('Vary')).toBe('Authorization');
      });
    });

    it('serves the small preview when asked', async () => {
      const answer = await view(admin, { ref, preview: '1' });

      expect(answer.status).toBe(200);
      expect(answer.header('Content-Type')).toBe('image/webp');
      expect((await sharp(answer.data as Buffer).metadata()).width).toBe(600);
    });

    it('answers bad names, missing files and writes', async () => {
      const gone = `waiting:${helper.userId}_${randomUUID()}.jpg`;

      expect((await view(admin, { ref: 'waiting:../.env' })).status).toBe(400);
      expect((await view(admin, {})).status).toBe(400);
      expect((await view(admin, { ref: gone })).status).toBe(404);
      expect((await view(admin, { ref }, 'DELETE')).status).toBe(405);
    });

    it('cannot be reached through the public image routes', async () => {
      const name = ref.slice('waiting:'.length);
      const media = (await import('@/pages/api/media/[...path].page')).default;
      const localImage = (await import('@/pages/api/localImage.page')).default;
      vi.spyOn(console, 'warn').mockImplementation(() => {});

      const climbs = [
        ['category', `../waiting-images/${name}`],
        ['category', `..\\waiting-images\\${name}`],
        ['banner', `../waiting-images/${name}`],
        ['product', 'original', `../waiting-images/${name}`],
        ['product', 'good', `../../waiting-images/${name}`],
      ];
      const answers = await Promise.all(
        climbs.map((segments) =>
          run(media, { method: 'GET', query: { path: segments } }),
        ),
      );
      answers.forEach((answer) => expect(answer.status).toBe(404));

      // A plain name is still served.
      fs.writeFileSync(path.join(root, 'category', 'shown.jpg'), 'x');
      const shown = await run(media, {
        method: 'GET',
        query: { path: ['category', 'shown.jpg'] },
      });
      expect(shown.status).toBe(200);

      const answer = await run(localImage, {
        method: 'GET',
        query: { imgUrl: path.join(area, name) },
      });
      expect(answer.status).toBe(404);
    });
  });

  describe('clean-up', () => {
    const now = new Date();
    const ago = (ms: number) => new Date(now.getTime() - ms);

    /** A picture and its preview, last written `age` ago. */
    const file = (age = 2 * HOUR): string => {
      const name = `${helper.userId}_${randomUUID()}`;
      fs.mkdirSync(area, { recursive: true });
      [`${name}.jpg`, `${name}.preview.webp`].forEach((entry) => {
        fs.writeFileSync(path.join(area, entry), 'x');
        fs.utimesSync(path.join(area, entry), ago(age), ago(age));
      });
      return `waiting:${name}.jpg`;
    };

    const kept = (ref: string) => {
      const name = ref.slice('waiting:'.length);
      const found = [name, `${path.parse(name).name}.preview.webp`].filter(
        (entry) => fs.existsSync(path.join(area, entry)),
      );
      expect([0, 2]).toContain(found.length);
      return found.length === 2;
    };

    const suggestion = async (
      status: SuggestionStatus,
      extra: {
        decidedAt?: Date;
        dismissedAt?: Date;
        expiresAt?: Date;
      } = {},
    ) => {
      const ref = file();
      const id = randomUUID();
      await prisma.suggestion.create({
        data: {
          id,
          authorId: helper.userId,
          authorName: 'Ann',
          action: 'product.images',
          itemType: 'product',
          itemId: id,
          field: 'images',
          oldValue: [],
          newValue: { images: [ref] },
          groupId: id,
          scopeKeys: [],
          deletesKeys: [],
          status,
          expiresAt: new Date(now.getTime() + DAY),
          ...extra,
        },
      });
      return ref;
    };

    it('removes what nothing needs and keeps the rest', async () => {
      const needed = {
        waiting: await suggestion('WAITING'),
        applying: await suggestion('APPLYING'),
        outdated: await suggestion('OUTDATED', { decidedAt: ago(DAY) }),
        failed: await suggestion('FAILED', { decidedAt: ago(DAY) }),
        justUploaded: file(60_000),
      };
      const unneeded = {
        rejected: await suggestion('REJECTED', { decidedAt: ago(HOUR) }),
        withdrawn: await suggestion('WITHDRAWN', { decidedAt: ago(HOUR) }),
        replaced: await suggestion('REPLACED', { decidedAt: ago(HOUR) }),
        approved: await suggestion('APPROVED', { decidedAt: ago(HOUR) }),
        expired: await suggestion('EXPIRED', { decidedAt: ago(HOUR) }),
        // Expired only by this very run.
        due: await suggestion('WAITING', { expiresAt: ago(60_000) }),
        dismissed: await suggestion('OUTDATED', {
          decidedAt: ago(DAY),
          dismissedAt: ago(HOUR),
        }),
        oldOutdated: await suggestion('OUTDATED', {
          decidedAt: ago(15 * DAY),
        }),
        oldFailed: await suggestion('FAILED', { decidedAt: ago(15 * DAY) }),
        orphan: file(),
      };

      await job.runSuggestionsCleanup(now);

      Object.entries(needed).forEach(([why, ref]) =>
        expect([why, kept(ref)]).toEqual([why, true]),
      );
      Object.entries(unneeded).forEach(([why, ref]) =>
        expect([why, kept(ref)]).toEqual([why, false]),
      );
    });
  });
});
