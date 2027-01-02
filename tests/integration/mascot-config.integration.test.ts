import type { NextApiRequest, NextApiResponse } from 'next';
import { Prisma, PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { createMocks, type RequestMethod } from 'node-mocks-http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  STARTING_SETTINGS,
  STARTING_SWITCH,
  type MasterSwitch,
} from '@/pages/lib/mascot/settings';
import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import {
  createStaffPrincipal,
  type StaffPrincipal,
} from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const STARTING = { master: STARTING_SWITCH, settings: STARTING_SETTINGS };
const CHANGED = {
  master: 'on' as const,
  settings: { ...STARTING_SETTINGS, heightPhone: 95, restMin: 0.2 },
};

describe('Mascot settings API (integration)', () => {
  let prisma: PrismaClient;
  let superuser: StaffPrincipal;
  let admin: StaffPrincipal;
  let helper: StaffPrincipal;
  let customer: StaffPrincipal;

  const call = async (
    method: RequestMethod,
    { token, body }: { token?: string; body?: object } = {},
  ) => {
    const handler = (await import('@/pages/api/mascot-config.page')).default;
    const { req, res } = createMocks({
      method,
      url: '/api/mascot-config',
      body,
      headers: token == null ? {} : { authorization: `Bearer ${token}` },
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    return {
      status: res._getStatusCode(),
      body: JSON.parse(res._getData() as string),
    };
  };

  const saveRaw = (master: MasterSwitch, settings: Prisma.InputJsonValue) =>
    prisma.mascotConfig.create({ data: { id: 1, master, settings } });

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    superuser = await createStaffPrincipal(prisma, 'SUPERUSER');
    admin = await createStaffPrincipal(prisma, 'ADMIN');
    helper = await createStaffPrincipal(prisma, 'HELPER');
    customer = await createStaffPrincipal(prisma, 'FREE');
  }, 180_000);

  beforeEach(async () => {
    await prisma.mascotConfig.deleteMany();
  });

  afterAll(async () => {
    await prisma.mascotConfig.deleteMany();
    await prisma.user.deleteMany({
      where: {
        id: { in: [superuser, admin, helper, customer].map((p) => p.userId) },
      },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it('gives the starting values when nothing is saved, and saves nothing', async () => {
    const res = await call('GET');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      message: expect.any(String),
      data: STARTING,
    });
    expect(await prisma.mascotConfig.count()).toBe(0);
  });

  it('lets only staff save', async () => {
    const refused = [
      { token: undefined, status: 401 },
      { token: 'garbage', status: 401 },
      { token: customer.accessToken, status: 401 },
      { token: helper.accessToken, status: 403 },
    ];
    for (const { token, status } of refused) {
      const res = await call('PUT', { token, body: CHANGED });
      expect(res.status).toBe(status);
      expect(res.body).toMatchObject({
        success: false,
        message: expect.any(String),
      });
    }
    expect(await prisma.mascotConfig.count()).toBe(0);
  });

  it('saves for an admin', async () => {
    const res = await call('PUT', { token: admin.accessToken, body: CHANGED });
    expect(res.status).toBe(200);
    expect((await call('GET')).body.data).toEqual(CHANGED);
  });

  it('saves for a superuser, again over the same row, and GET returns it', async () => {
    const first = await call('PUT', {
      token: superuser.accessToken,
      body: CHANGED,
    });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({
      success: true,
      message: expect.any(String),
      data: CHANGED,
    });
    expect((await call('GET')).body.data).toEqual(CHANGED);

    const off = { ...STARTING, master: 'off' };
    const second = await call('PUT', {
      token: superuser.accessToken,
      body: off,
    });
    expect(second.status).toBe(200);
    expect((await call('GET')).body.data).toEqual(off);
    expect(await prisma.mascotConfig.count()).toBe(1);
  });

  it.each<[string, object, string]>([
    [
      'a value out of range',
      { ...CHANGED, settings: { ...STARTING_SETTINGS, heightPhone: 1000 } },
      'settings.heightPhone',
    ],
    [
      'a value that is no number',
      { ...CHANGED, settings: { ...STARTING_SETTINGS, gravity: '16' } },
      'settings.gravity',
    ],
    [
      'a pair the wrong way round',
      {
        ...CHANGED,
        settings: { ...STARTING_SETTINGS, restMin: 20, restMax: 10 },
      },
      'settings.restMin',
    ],
    [
      'an unknown setting',
      { ...CHANGED, settings: { ...STARTING_SETTINGS, wings: 2 } },
      'wings',
    ],
    ['an unknown key beside them', { ...CHANGED, id: 2 }, 'id'],
    ['an unknown switch', { ...CHANGED, master: 'everyone' }, 'master'],
    [
      'a missing setting',
      { ...CHANGED, settings: { ...STARTING_SETTINGS, gravity: undefined } },
      'settings.gravity',
    ],
    ['a missing switch', { settings: STARTING_SETTINGS }, 'master'],
    ['missing settings', { master: 'on' }, 'settings'],
  ])('refuses %s and keeps what was saved', async (_name, body, field) => {
    await saveRaw(CHANGED.master, CHANGED.settings);
    const res = await call('PUT', { token: superuser.accessToken, body });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain(field);
    expect(await prisma.mascotConfig.findMany()).toEqual([
      expect.objectContaining({ id: 1, ...CHANGED }),
    ]);
  });

  it('is readable by everyone, whatever token comes along', async () => {
    await saveRaw(CHANGED.master, CHANGED.settings);
    const expired = jwt.sign(
      { userId: customer.userId, grade: 'FREE' },
      process.env.ACCESS_TOKEN_SECRET as string,
      { expiresIn: -60 },
    );
    for (const token of [undefined, customer.accessToken, 'garbage', expired]) {
      const res = await call('GET', { token });
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual(CHANGED);
    }
  });

  it('can not hold an unknown switch, even when changed by hand', async () => {
    await saveRaw('on', {});
    await expect(
      prisma.$executeRaw`UPDATE "MascotConfig" SET "master" = 'everyone'`,
    ).rejects.toThrow('MascotMaster');
    expect((await call('GET')).body.data.master).toBe('on');
  });

  it('replaces only the broken parts of what was saved', async () => {
    await saveRaw('on', {
      heightPhone: 95,
      heightDesktop: 5000,
      gravity: 'heavy',
      restMin: 50,
      restMax: 10,
      wings: 2,
    });
    const res = await call('GET');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      master: 'on',
      settings: { ...STARTING_SETTINGS, heightPhone: 95 },
    });
  });

  it.each<[string, Prisma.InputJsonValue]>([
    ['a text', 'broken'],
    ['a list', [1, 2]],
    ['a number', 7],
  ])(
    'gives the starting values when %s was saved, but keeps the switch',
    async (_name, settings) => {
      await saveRaw('off', settings);
      expect((await call('GET')).body.data).toEqual({
        master: 'off',
        settings: STARTING_SETTINGS,
      });
    },
  );

  it.each<RequestMethod>(['POST', 'PATCH', 'DELETE'])(
    'refuses %s',
    async (method) => {
      const res = await call(method, {
        token: superuser.accessToken,
        body: CHANGED,
      });
      expect(res.status).toBe(405);
      expect(res.body).toEqual({
        success: false,
        message: expect.any(String),
      });
      expect(await prisma.mascotConfig.count()).toBe(0);
    },
  );
});
