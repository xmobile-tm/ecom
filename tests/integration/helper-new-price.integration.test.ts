import { Readable } from 'node:stream';

import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks, RequestMethod } from 'node-mocks-http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal, StaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;

const ROUTES = {
  prices: () => import('@/pages/api/prices/index.page'),
  category: () => import('@/pages/api/category.page'),
  'approvals/approve': () => import('@/pages/api/approvals/approve.page'),
  'approvals/reject': () => import('@/pages/api/approvals/reject.page'),
};
type Route = keyof typeof ROUTES;

const BOUNDARY = 'newprice';

describe('Helper new prices (integration)', () => {
  let prisma: PrismaClient;
  let helper: StaffPrincipal;
  let other: StaffPrincipal;
  let admin: StaffPrincipal;
  let rateId: number;

  const call = async (
    route: Route,
    {
      who = helper,
      method = 'POST',
      body,
      form,
    }: {
      who?: StaffPrincipal;
      method?: RequestMethod;
      body?: object;
      form?: Record<string, string>;
    },
  ) => {
    const handler = (await ROUTES[route]()).default as Handler;
    const { req: mock, res } = createMocks({
      method,
      url: `/api/${route}`,
      body: body as Record<string, unknown>,
      cookies: {},
      headers: {
        authorization: `Bearer ${who.accessToken}`,
        ...(form
          ? { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` }
          : {}),
      },
    });
    Object.assign(res, { revalidate: async () => {} });
    const payload = [
      ...Object.entries(form ?? {}).map(
        ([name, value]) =>
          `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}`,
      ),
      `--${BOUNDARY}--`,
    ].join('\r\n');
    const req = form
      ? Object.assign(Readable.from(Buffer.from(payload)), {
          url: mock.url,
          method,
          headers: mock.headers,
          query: mock.query,
          cookies: {},
        })
      : mock;
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    return {
      status: res._getStatusCode(),
      body: JSON.parse(res._getData() as string),
    };
  };

  /** What the add-price dialog sends for a typed dollar price. */
  const dialog = (name: string, extra: object = {}) => ({
    name,
    price: '10.5',
    priceInTmt: '210',
    categoryId: null as string | null,
    dollarRateId: rateId,
    ...extra,
  });

  const newPrice = (body: object, who = helper) =>
    call('prices', { who, body });

  const sent = ({ status, body }: Awaited<ReturnType<typeof call>>) => {
    expect([status, body.code]).toEqual([202, 'SENT_FOR_APPROVAL']);
    return {
      id: body.data.suggestionIds[0] as string,
      placeholder: body.data.placeholderIds[0] as string,
    };
  };

  const approve = (id: string, extra: object = {}) =>
    call('approvals/approve', { who: admin, body: { id, ...extra } });

  const newCategory = async () =>
    sent(
      await call('category', {
        form: { name: JSON.stringify({ en: 'NewPrice Category' }) },
      }),
    );

  const prices = () =>
    prisma.prices.findMany({ where: { name: { startsWith: 'NewPrice' } } });

  const setRate = (rate: number) =>
    prisma.dollarRate.update({ where: { id: rateId }, data: { rate } });

  const clean = async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.prices.deleteMany({
      where: { name: { startsWith: 'NewPrice' } },
    });
    await prisma.category.deleteMany({
      where: { name: { contains: 'NewPrice' } },
    });
  };

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    other = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    rateId = (
      await prisma.dollarRate.create({ data: { name: 'NewPrice', rate: 20 } })
    ).id;
  }, 180_000);

  beforeEach(async () => {
    await clean();
    await setRate(20);
  });

  afterAll(async () => {
    await clean();
    await prisma.dollarRate.delete({ where: { id: rateId } });
    await prisma.user.deleteMany({
      where: { id: { in: [helper.userId, other.userId, admin.userId] } },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it('creates the price only on approval, at the rate of that moment', async () => {
    const { id } = sent(await newPrice(dialog(' NewPrice Phone ')));
    expect(await prices()).toEqual([]);

    await setRate(30);
    expect((await approve(id)).status).toBe(200);

    expect(await prices()).toMatchObject([
      {
        name: 'NewPrice Phone',
        price: '10.5',
        priceInTmt: '315',
        displayPriceTmt: '320',
        dollarRateId: rateId,
      },
    ]);
  });

  it('keeps a manat price the Helper typed', async () => {
    const { id } = sent(
      await newPrice(dialog('NewPrice Typed', { priceInTmt: '250' })),
    );
    await setRate(30);
    expect((await approve(id)).status).toBe(200);
    expect(await prices()).toMatchObject([{ priceInTmt: '250' }]);
  });

  it('refuses a name that is live or already waiting', async () => {
    sent(await newPrice(dialog('NewPrice Twice')));
    for (const who of [helper, other]) {
      const again = await newPrice(dialog('NewPrice Twice '), who);
      expect([again.status, again.body.code]).toEqual([409, 'SUGGESTION_HELD']);
    }

    await prisma.prices.create({
      data: { name: 'NewPrice Live', price: '1' },
    });
    const live = await newPrice(dialog(' NewPrice Live'));
    expect([live.status, live.body.message]).toEqual([400, 'priceExists']);
  });

  it('refuses at approval a name taken in the meantime', async () => {
    const { id } = sent(await newPrice(dialog('NewPrice Race')));
    await prisma.prices.create({ data: { name: 'NewPrice Race', price: '1' } });

    const late = await approve(id);
    expect([late.body.success, late.body.data.reason]).toEqual([
      false,
      'priceExists',
    ]);
    expect(await prices()).toHaveLength(1);
  });

  it('refuses the whole request for anything not covered or invalid', async () => {
    const extra = await newPrice(dialog('NewPrice Extra', { id: 'mine' }));
    expect(extra.body.code).toBe('HELPER_NEEDS_APPROVAL');
    const sale = await newPrice(
      dialog('NewPrice Sale', { salePriceTmt: '999' }),
    );
    expect(sale.body.message).toBe('salePriceInvalid');
    const gone = await newPrice(
      dialog('NewPrice Gone', { categoryId: 'missing' }),
    );
    expect(gone.status).toBe(400);
    expect(await prisma.suggestion.count()).toBe(0);
  });

  it('asks before approving a price near zero', async () => {
    const { id } = sent(
      await newPrice(
        dialog('NewPrice Cheap', { price: '0.01', priceInTmt: '0.2' }),
      ),
    );
    expect((await approve(id)).body.code).toBe('CONFIRM_REQUIRED');
    expect(await prices()).toEqual([]);
    expect((await approve(id, { confirmed: true })).status).toBe(200);
  });

  it('creates a new category first and then its price', async () => {
    const category = await newCategory();
    const price = sent(
      await newPrice(
        dialog('NewPrice Inside', { categoryId: category.placeholder }),
      ),
    );

    expect((await approve(price.id)).body.code).toBe('PARENT_NOT_APPROVED');
    expect(await prices()).toEqual([]);

    expect((await approve(category.id)).status).toBe(200);
    expect((await approve(price.id)).status).toBe(200);
    const made = await prisma.category.findFirstOrThrow({
      where: { name: { contains: 'NewPrice' } },
    });
    expect(await prices()).toMatchObject([{ categoryId: made.id }]);
  });

  it('rejects the price along with its new category', async () => {
    const category = await newCategory();
    const price = sent(
      await newPrice(
        dialog('NewPrice Orphan', { categoryId: category.placeholder }),
      ),
    );

    const rejected = await call('approvals/reject', {
      who: admin,
      body: { id: category.id, withChildren: true },
    });
    expect(rejected.status).toBe(200);

    expect(
      await prisma.suggestion.findUniqueOrThrow({ where: { id: price.id } }),
    ).toMatchObject({ status: 'REJECTED' });
    expect((await approve(price.id)).body.success).toBe(false);
    expect(await prices()).toEqual([]);
  });
});
