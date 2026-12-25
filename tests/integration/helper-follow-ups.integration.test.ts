import { Readable } from 'node:stream';

import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks, RequestMethod } from 'node-mocks-http';
import type { ApprovalCard } from '@/lib/suggestions/apiTypes';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal, StaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;

const ROUTES = {
  product: () => import('@/pages/api/product/index.page'),
  prices: () => import('@/pages/api/prices/index.page'),
  category: () => import('@/pages/api/category.page'),
  'approvals/approve': () => import('@/pages/api/approvals/approve.page'),
  'approvals/reject': () => import('@/pages/api/approvals/reject.page'),
  'approvals/item': () => import('@/pages/api/approvals/item.page'),
  'approvals/bulk': () => import('@/pages/api/approvals/bulk.page'),
};
type Route = keyof typeof ROUTES;

const BOUNDARY = 'followup';
const PREFIX = 'FollowUp';

describe('Helper follow-ups on waiting things (integration)', () => {
  let prisma: PrismaClient;
  let helper: StaffPrincipal;
  let other: StaffPrincipal;
  let admin: StaffPrincipal;
  let categoryId: string;
  let brandId: string;

  const call = async (
    route: Route,
    {
      who = helper,
      method = 'POST',
      body,
      form,
      file,
      query,
    }: {
      who?: StaffPrincipal;
      method?: RequestMethod;
      body?: object;
      form?: Record<string, string>;
      /** Adds an upload under this field name. */
      file?: string;
      query?: Record<string, string>;
    },
  ) => {
    const handler = (await ROUTES[route]()).default as Handler;
    const { req: mock, res } = createMocks({
      method,
      url: `/api/${route}`,
      body: body as Record<string, unknown>,
      query,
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
      ...(file
        ? [
            `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${file}"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\nxx`,
          ]
        : []),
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

  /** What the add-product form posts, with no picture picked. */
  const productForm = (name: string, extra: Record<string, string> = {}) => ({
    name: JSON.stringify({ en: `${PREFIX} ${name}` }),
    categoryId,
    brandId,
    description: '',
    price: '',
    tags: '[]',
    isOutOfStock: 'false',
    ...extra,
  });

  const newProduct = (
    name: string,
    extra: Record<string, string> = {},
    who = helper,
  ) => call('product', { who, form: productForm(name, extra) });

  const sent = ({ status, body }: Awaited<ReturnType<typeof call>>) => {
    expect([status, body.code]).toEqual([202, 'SENT_FOR_APPROVAL']);
    return {
      id: body.data.suggestionIds[0] as string,
      placeholder: body.data.placeholderIds?.[0] as string,
    };
  };

  const newCategory = async () =>
    sent(
      await call('category', {
        form: { name: JSON.stringify({ en: `${PREFIX} Category` }) },
      }),
    );

  const newPrice = async (name: string, extra: object = {}) =>
    call('prices', {
      body: {
        name: `${PREFIX} ${name}`,
        price: '10',
        priceInTmt: '200',
        categoryId: null,
        ...extra,
      },
    });

  const livePrice = (name: string, extra: object = {}) =>
    prisma.prices.create({
      data: {
        name: `${PREFIX} ${name}`,
        price: '10',
        priceInTmt: '200',
        ...extra,
      },
    });

  const approve = (id: string) =>
    call('approvals/approve', { who: admin, body: { id } });

  const products = () =>
    prisma.product.findMany({ where: { name: { contains: PREFIX } } });

  const statusOf = async (id: string) =>
    (await prisma.suggestion.findUniqueOrThrow({ where: { id } })).status;

  const clean = async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.product.deleteMany({
      where: { name: { contains: PREFIX } },
    });
    await prisma.prices.deleteMany({
      where: { name: { startsWith: PREFIX } },
    });
    await prisma.category.deleteMany({
      where: { name: { contains: `${PREFIX} Category` } },
    });
  };

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    other = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    categoryId = (
      await prisma.category.create({
        data: {
          name: JSON.stringify({ en: `${PREFIX} Shelf` }),
          slug: 'followup-shelf',
        },
      })
    ).id;
    brandId = (
      await prisma.brand.create({
        data: { name: `${PREFIX} Brand` },
      })
    ).id;
  }, 180_000);

  beforeEach(clean);

  afterAll(async () => {
    await clean();
    await prisma.category.delete({ where: { id: categoryId } });
    await prisma.brand.delete({ where: { id: brandId } });
    await prisma.user.deleteMany({
      where: { id: { in: [helper.userId, other.userId, admin.userId] } },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  const editProduct = (
    productId: string,
    form: Record<string, string>,
    who = helper,
  ) => call('product', { who, method: 'PUT', query: { productId }, form });

  const editPrices = (pricePairs: object[], who = helper) =>
    call('prices', { who, method: 'PUT', body: { pricePairs } });

  const deletePrice = (id: string, who = helper) =>
    call('prices', { who, method: 'DELETE', query: { id } });

  const approveAll = async (ids: string[]) => {
    const { body } = await call('approvals/bulk', {
      who: admin,
      body: { action: 'approve', ids },
    });
    expect(
      body.data.results.filter((result: { ok: boolean }) => !result.ok),
    ).toEqual([]);
  };

  const row = (id: string) =>
    prisma.suggestion.findUniqueOrThrow({ where: { id } });

  const waiting = () =>
    prisma.suggestion.findMany({
      where: { status: 'WAITING' },
      orderBy: { createdAt: 'asc' },
    });

  const madeProduct = async () => (await products())[0];
  const madePrice = (name: string) =>
    prisma.prices.findFirstOrThrow({ where: { name: `${PREFIX} ${name}` } });

  it('folds edits of a waiting price into its creation', async () => {
    const live = await livePrice('Live');
    const price = sent(await newPrice('Draft'));
    const category = await newCategory();

    const edit = sent(
      await editPrices([
        {
          id: price.placeholder,
          name: `${PREFIX} Renamed`,
          price: '12',
          priceInTmt: '250',
          salePriceTmt: '240',
          categoryId: category.placeholder,
        },
        { id: live.id, name: `${PREFIX} Live renamed` },
      ]),
    );
    expect((await row(price.id)).status).toBe('REPLACED');
    expect((await row(edit.id)).newValue).toMatchObject({
      name: `${PREFIX} Renamed`,
      price: '12',
      priceInTmt: '250',
      salePriceTmt: '240',
      categoryId: category.placeholder,
    });
    expect(await waiting()).toHaveLength(3);

    const same = await editPrices([{ id: price.placeholder, price: '12.00' }]);
    expect(same.body.code).toBe('SUGGESTION_NOTHING_CHANGED');
    const unchanged = await editPrices([
      { id: price.placeholder, isOutOfStock: false },
    ]);
    expect(unchanged.body.code).toBe('SUGGESTION_NOTHING_CHANGED');
    const badSale = await editPrices([
      { id: price.placeholder, salePriceTmt: '900' },
    ]);
    expect(badSale.body.message).toBe('salePriceInvalid');
    const foreign = await editPrices(
      [{ id: price.placeholder, name: 'x' }],
      other,
    );
    expect(foreign.status).toBe(404);
    expect((await deletePrice(price.placeholder, other)).status).toBe(404);

    await approveAll((await waiting()).map(({ id }) => id));
    expect(await madePrice('Renamed')).toMatchObject({
      price: '12',
      priceInTmt: '250',
      salePriceTmt: '240',
    });
    expect((await madePrice('Live renamed')).id).toBe(live.id);

    // Approved, so the placeholder now means the real price.
    sent(await editPrices([{ id: price.placeholder, name: 'FollowUp Later' }]));
    expect((await waiting())[0].action).toBe('price.edit');
  });

  it('withdraws a waiting price on delete, unless something uses it', async () => {
    const price = sent(await newPrice('Gone'));
    const product = sent(
      await newProduct('User', { price: `[${price.placeholder}]` }),
    );

    const refused = await deletePrice(price.placeholder);
    expect(refused.status).toBe(409);
    expect(await statusOf(price.id)).toBe('WAITING');
    expect(await statusOf(product.id)).toBe('WAITING');

    const free = sent(await newPrice('Free'));
    const withdrawn = await deletePrice(free.placeholder);
    expect([withdrawn.status, withdrawn.body.success]).toEqual([200, true]);
    expect(await statusOf(free.id)).toBe('WITHDRAWN');
  });

  it('folds edits of a waiting product into its creation', async () => {
    const product = sent(await newProduct('Draft'));
    const category = await newCategory();
    const price = sent(await newPrice('Picked'));

    const edit = sent(
      await editProduct(product.placeholder, {
        name: JSON.stringify({ en: `${PREFIX} Final` }),
        categoryId: category.placeholder,
        description: JSON.stringify({ en: 'Words' }),
        price: `[${price.placeholder}]`,
        tags: JSON.stringify([`64 GB [${price.placeholder}]`]),
        isOutOfStock: 'true',
      }),
    );
    expect(await waiting()).toHaveLength(3);
    expect((await row(edit.id)).action).toBe('product.create');

    const image = await call('product', {
      method: 'PUT',
      query: { productId: product.placeholder },
      form: productForm('Final'),
      file: 'imageUrl0',
    });
    expect(image.body.code).toBe('HELPER_NEEDS_APPROVAL');
    const foreign = await editProduct(
      product.placeholder,
      { isOutOfStock: 'false' },
      other,
    );
    expect(foreign.status).toBe(404);

    await approveAll([edit.id, price.id, category.id]);
    const made = await madeProduct();
    const picked = await madePrice('Picked');
    expect(made).toMatchObject({
      description: JSON.stringify({ en: 'Words' }),
      price: `[${picked.id}]`,
      tags: [`64 GB [${picked.id}]`],
    });
    expect(picked.productId).toBe(made.id);
  });

  it('keeps a choice of a price made for the product apart', async () => {
    const product = sent(await newProduct('Mutual'));
    const price = sent(
      await newPrice('Child', { productId: product.placeholder }),
    );
    const form = {
      price: `[${price.placeholder}]`,
      tags: JSON.stringify([`1 TB [${price.placeholder}]`]),
    };
    const { body } = await editProduct(product.placeholder, form);
    expect(body.code).toBe('SENT_FOR_APPROVAL');
    const rows = await waiting();
    expect(rows.map((r) => [r.action, r.field]).sort()).toEqual([
      ['price.create', 'create'],
      ['product.create', 'create'],
      ['product.edit', 'price'],
      ['product.edit', 'tags'],
    ]);
    // The same form again changes nothing.
    const again = await editProduct(product.placeholder, form);
    expect(again.body.code).toBe('SUGGESTION_NOTHING_CHANGED');

    const cards = await call('approvals/item', {
      who: admin,
      method: 'GET',
      query: { itemType: 'product', id: product.placeholder },
    });
    expect(JSON.stringify(cards.body.data)).toContain(`${PREFIX} Mutual`);

    await approveAll(rows.map(({ id }) => id).reverse());
    const made = await madeProduct();
    const child = await madePrice('Child');
    expect(child.productId).toBe(made.id);
    expect(made).toMatchObject({
      price: `[${child.id}]`,
      tags: [`1 TB [${child.id}]`],
    });
  });

  it('takes such a choice back, and rejects it with the product', async () => {
    const product = sent(await newProduct('Undo'));
    const price = sent(
      await newPrice('Back', { productId: product.placeholder }),
    );
    const tags = JSON.stringify([`S [${price.placeholder}]`]);
    const first = sent(await editProduct(product.placeholder, { tags }));

    const undone = await editProduct(product.placeholder, { tags: '[]' });
    expect(undone.body.data.replaced).toEqual([first.id]);
    expect(await statusOf(first.id)).toBe('WITHDRAWN');

    const second = sent(await editProduct(product.placeholder, { tags }));
    await call('approvals/reject', {
      who: admin,
      body: { id: product.id, withChildren: true },
    });
    expect(await statusOf(price.id)).toBe('REJECTED');
    expect(await statusOf(second.id)).toBe('REJECTED');
  });

  it('does not go in a circle when the product already names it', async () => {
    const price = sent(await newPrice('Named'));
    const product = sent(
      await newProduct('Namer', { price: `[${price.placeholder}]` }),
    );
    const owned = await editPrices([
      { id: price.placeholder, productId: product.placeholder },
    ]);
    expect(owned.body.code).toBe('SUGGESTION_NOTHING_CHANGED');
    const elsewhere = await prisma.product.create({
      data: {
        name: JSON.stringify({ en: `${PREFIX} Elsewhere` }),
        slug: 'followup-elsewhere',
        categoryId,
      },
    });
    const taken = await editPrices([
      { id: price.placeholder, productId: elsewhere.id },
    ]);
    expect(taken.body.message).toBe('priceTakenByAnotherProduct');
    await approveAll([product.id, price.id]);
  });

  const allCards = async () => {
    const { approvalCards } = await import('@/lib/suggestions/view');
    return approvalCards(
      { userId: admin.userId, canDecide: true },
      await prisma.suggestion.findMany({ orderBy: { createdAt: 'asc' } }),
    );
  };

  const cardsFor = async (itemType: string, id = '') => {
    const { body } = await call('approvals/item', {
      who: admin,
      method: 'GET',
      query: { itemType, ...(id ? { id } : {}) },
    });
    return body.data.items as ApprovalCard[];
  };

  /** Everything a card says, without the ids that are only for requests. */
  const textOf = (cards: ApprovalCard[]) =>
    JSON.stringify(
      cards.map(({ itemName, lines, warnings, group }) => ({
        itemName,
        lines,
        warnings,
        group: group.name,
      })),
    );

  it('sets the stock of a waiting price and applies it on approval', async () => {
    const owner = await prisma.product.create({
      data: {
        name: JSON.stringify({ en: `${PREFIX} Owner` }),
        slug: 'followup-owner',
        categoryId,
      },
    });
    const sold = sent(await newPrice('Sold', { productId: owner.id }));
    const back = sent(await newPrice('Back again'));
    const marked = sent(
      await editPrices([{ id: sold.placeholder, isOutOfStock: true }]),
    );
    sent(await editPrices([{ id: back.placeholder, isOutOfStock: true }]));
    sent(await editPrices([{ id: back.placeholder, isOutOfStock: false }]));

    const card = (await cardsFor('price')).find((c) => c.id === marked.id);
    expect(card?.lines).toContainEqual({
      label: 'approvalFieldStock',
      from: null,
      to: 'approvalOutOfStock',
    });

    await approveAll((await waiting()).map(({ id }) => id));
    expect((await madePrice('Sold')).outOfStockAt).not.toBeNull();
    expect((await madePrice('Back again')).outOfStockAt).toBeNull();
    // Its only price is sold out, so the product is too.
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: owner.id } }))
        .outOfStockAt,
    ).not.toBeNull();
  });

  it('groups a new price under its product, without raw ids', async () => {
    const owner = await prisma.product.create({
      data: {
        name: JSON.stringify({ en: `${PREFIX} Grouped` }),
        slug: 'followup-grouped',
        categoryId,
        imgUrls: ['grouped.jpg'],
      },
    });
    const price = sent(await newPrice('Extra', { productId: owner.id }));
    sent(
      await editProduct(owner.id, {
        tags: JSON.stringify([`XL [${price.placeholder}]`]),
      }),
    );
    const group = {
      key: `product:${owner.id}`,
      name: `${PREFIX} Grouped`,
      pictureUrl: expect.stringContaining('grouped'),
    };

    const cards = await cardsFor('product', owner.id);
    expect(cards.map((card) => card.action).sort()).toEqual([
      'price.create',
      'product.edit',
    ]);
    cards.forEach((card) => expect(card.group).toEqual(group));
    expect(textOf(cards)).not.toMatch(/new-[0-9a-f]{8}/);
    expect((await cardsFor('price')).map((card) => card.id)).toContain(
      price.id,
    );

    await approveAll(cards.map((card) => card.id));
    const history = await allCards();
    history.forEach((card) => expect(card.group).toEqual(group));
    expect(textOf(history)).not.toMatch(/new-[0-9a-f]{8}/);
  });

  it('keeps cards of rejected new things free of placeholders', async () => {
    const product = sent(await newProduct('Refused'));
    const price = sent(
      await newPrice('Refused price', { productId: product.placeholder }),
    );
    sent(
      await editProduct(product.placeholder, {
        price: `[${price.placeholder}]`,
      }),
    );
    await call('approvals/reject', {
      who: admin,
      body: { id: product.id, withChildren: true },
    });
    const cards = await allCards();
    expect(cards).toHaveLength(3);
    cards.forEach((card) =>
      expect(card.group).toMatchObject({ name: `${PREFIX} Refused` }),
    );
    expect(textOf(cards)).not.toMatch(/new-[0-9a-f]{8}/);
  });

  it('lets live things use waiting prices and products', async () => {
    const target = await prisma.product.create({
      data: {
        name: JSON.stringify({ en: `${PREFIX} Target` }),
        slug: 'followup-target',
        categoryId,
        brandId,
      },
    });
    const price = sent(await newPrice('For live'));
    const tags = JSON.stringify([`[${price.placeholder}]`]);
    const edit = sent(
      await editProduct(target.id, {
        price: `[${price.placeholder}]`,
        tags,
      }),
    );
    const product = sent(await newProduct('Waiting'));
    const loose = await livePrice('Loose');
    const move = sent(
      await editPrices([{ id: loose.id, productId: product.placeholder }]),
    );
    // The waiting product then picks the live price too: still no clash.
    sent(await editProduct(product.placeholder, { price: `[${loose.id}]` }));
    expect(await statusOf(move.id)).toBe('WAITING');

    const made = sent(
      await newPrice('Made for', { productId: product.placeholder }),
    );
    const thief = await editProduct(target.id, {
      price: `[${made.placeholder}]`,
    });
    expect(thief.body.message).toBe('priceTakenByAnotherProduct');

    expect((await approve(edit.id)).body.code).toBe('PARENT_NOT_APPROVED');
    await approveAll((await waiting()).map(({ id }) => id));
    const forLive = await madePrice('For live');
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: target.id } }),
    ).toMatchObject({ price: `[${forLive.id}]`, tags: [`[${forLive.id}]`] });
    const waited = await prisma.product.findFirstOrThrow({
      where: { name: { contains: `${PREFIX} Waiting` } },
    });
    expect(waited.price).toBe(`[${loose.id}]`);
    expect((await madePrice('Loose')).productId).toBe(waited.id);
    expect((await madePrice('Made for')).productId).toBe(waited.id);
  });
});
