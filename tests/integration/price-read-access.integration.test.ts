import { PrismaClient, UserRole } from '@prisma/client';
import jwt from 'jsonwebtoken';
import type { NextApiHandler, NextApiRequest, NextApiResponse } from 'next';
import { createMocks } from 'node-mocks-http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AUTH_REFRESH_COOKIE_NAME } from '@/pages/lib/constants';
import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal, StaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

/**
 * Who may read prices. One price by id is public (the storefront needs it);
 * the whole list, any filtered part of it, and the exchange rates are staff
 * only.
 */
describe('reading prices and rates (integration)', () => {
  let prisma: PrismaClient;
  let priceId: string;
  let categoryId: string;
  let rateId: number;
  let admin: StaffPrincipal;
  let superuser: StaffPrincipal;
  let customer: StaffPrincipal;
  let removedAdmin: StaffPrincipal;

  type Call = {
    query?: Record<string, string>;
    token?: string;
    cookies?: Record<string, string>;
  };

  const read = async (
    route: '/api/prices' | '/api/prices/rate',
    { query = {}, token, cookies = {} }: Call = {},
  ) => {
    const { default: handler } = (await (route === '/api/prices'
      ? import('@/pages/api/prices/index.page')
      : import('@/pages/api/prices/rate.page'))) as { default: NextApiHandler };
    const { req, res } = createMocks({
      method: 'GET',
      url: `${route}?${new URLSearchParams(query)}`,
      query,
      cookies,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    return {
      status: res._getStatusCode(),
      body: JSON.parse(res._getData() as string),
      headers: res._getHeaders(),
    };
  };

  beforeAll(async () => {
    const { databaseUrl, catalog } = await prepareIntegrationWorker();
    priceId = catalog.priceId;
    categoryId = catalog.categoryId;
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    ({ id: rateId } = await prisma.dollarRate.create({
      data: { name: 'read-access-rate', rate: 21, currency: 'TMT' },
    }));
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    superuser = await createStaffPrincipal(prisma, UserRole.SUPERUSER);
    customer = await createStaffPrincipal(prisma, UserRole.FREE);
    removedAdmin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    await prisma.user.update({
      where: { id: removedAdmin.userId },
      data: { deletedAt: new Date() },
    });
  }, 180_000);

  afterAll(async () => {
    await prisma.dollarRate.delete({ where: { id: rateId } });
    await prisma.user.deleteMany({
      where: {
        id: {
          in: [admin, superuser, customer, removedAdmin].map((u) => u.userId),
        },
      },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  describe('one price by id', () => {
    it.each(['plain', 'bracketed'])('is public (%s id)', async (form) => {
      const id = form === 'plain' ? priceId : `[${priceId}]`;
      const { status, body } = await read('/api/prices', { query: { id } });
      expect(status).toBe(200);
      expect(body.data.id).toBe(priceId);
    });

    it('also works for a signed-in customer', async () => {
      const { status, body } = await read('/api/prices', {
        query: { id: priceId },
        token: customer.accessToken,
      });
      expect(status).toBe(200);
      expect(body.data.id).toBe(priceId);
    });

    it('works with a broken token, as it did before', async () => {
      const { status } = await read('/api/prices', {
        query: { id: priceId },
        token: 'undefined',
      });
      expect(status).toBe(200);
    });

    it.each(['', 'no-such-price', '%'])(
      'returns no price, never the list, for id "%s"',
      async (id) => {
        const { status, body } = await read('/api/prices', { query: { id } });
        expect(status).toBe(200);
        expect(body.data).toBeNull();
      },
    );

    it('ignores list filters sent along with the id', async () => {
      const { body } = await read('/api/prices', {
        query: { id: priceId, categoryId, searchKeyword: '' },
      });
      expect(Array.isArray(body.data)).toBe(false);
      expect(body.data.id).toBe(priceId);
    });
  });

  // Built inside the test: the ids exist only after beforeAll.
  const LISTS: [
    name: string,
    route: '/api/prices' | '/api/prices/rate',
    query: () => Record<string, string>,
  ][] = [
    ['the whole price list', '/api/prices', () => ({})],
    ['a search', '/api/prices', () => ({ searchKeyword: 'a' })],
    ['a category', '/api/prices', () => ({ categoryId })],
    ['a product', '/api/prices', () => ({ productId: 'p' })],
    ['the free prices', '/api/prices', () => ({ unassigned: 'true' })],
    ['the rates', '/api/prices/rate', () => ({})],
    ['one rate', '/api/prices/rate', () => ({ currency: 'TMT' })],
  ];

  describe.each(LISTS)('%s', (_name, route, query) => {
    it('is refused to a visitor', async () => {
      const { status, body } = await read(route, { query: query() });
      expect(status).toBe(401);
      expect(body.data).toBeUndefined();
    });

    it('is refused to a customer', async () => {
      const { status, body } = await read(route, {
        query: query(),
        token: customer.accessToken,
      });
      expect(status).toBe(401);
      expect(body).toEqual({ success: false, message: 'Unauthorized' });
    });

    it('is refused to a removed admin whose token is still valid', async () => {
      const { status, body } = await read(route, {
        query: query(),
        token: removedAdmin.accessToken,
      });
      expect(status).toBe(401);
      expect(body.data).toBeUndefined();
    });

    it('is refused for a forged token', async () => {
      const token = jwt.sign(
        { userId: admin.userId, grade: 'SUPERUSER' },
        'not-the-secret',
      );
      const { status } = await read(route, { query: query(), token });
      expect(status).toBe(401);
    });

    it('is given to an admin and a superuser', async () => {
      const [asAdmin, asSuperuser] = await Promise.all(
        [admin, superuser].map(({ accessToken }) =>
          read(route, { query: query(), token: accessToken }),
        ),
      );
      expect(asAdmin.status).toBe(200);
      expect(asAdmin.body.success).toBe(true);
      expect(asSuperuser).toMatchObject({ status: 200, body: asAdmin.body });
    });
  });

  it('gives staff the seeded price and rate', async () => {
    const token = admin.accessToken;
    const prices = await read('/api/prices', { token });
    expect(prices.body.data.map((p: { id: string }) => p.id)).toContain(
      priceId,
    );
    const rates = await read('/api/prices/rate', { token });
    expect(rates.body.data.map((r: { id: number }) => r.id)).toContain(rateId);
  });

  it('GET /api/prices/rate rejects an unknown currency from staff', async () => {
    const { status } = await read('/api/prices/rate', {
      token: admin.accessToken,
      query: { currency: 'INVALID' },
    });
    expect(status).toBe(400);
  });

  // A form left open past the access token's lifetime.
  it.each(['/api/prices', '/api/prices/rate'] as const)(
    'renews an expired staff token from the cookie: %s',
    async (route) => {
      const { generateTokens } = await import('@/pages/api/utils/tokenUtils');
      vi.useFakeTimers({ now: Date.now() - 48 * 60 * 60 * 1000 });
      const old = generateTokens(admin.userId, UserRole.ADMIN);
      vi.useRealTimers();
      const { status, headers } = await read(route, {
        token: old.accessToken,
        cookies: { [AUTH_REFRESH_COOKIE_NAME]: old.refreshToken },
      });
      expect(status).toBe(200);
      expect(String(headers.authorization)).toMatch(/^Bearer \S+/);
    },
  );
});
