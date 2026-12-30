import { Readable } from 'node:stream';

import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks, RequestMethod } from 'node-mocks-http';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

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
  brand: () => import('@/pages/api/brand/index.page'),
};
type Route = keyof typeof ROUTES;

const BOUNDARY = 'newproduct';
const PREFIX = 'NewProduct';

describe('Helper new products (integration)', () => {
  let prisma: PrismaClient;
  let helper: StaffPrincipal;
  let other: StaffPrincipal;
  let admin: StaffPrincipal;
  let categoryId: string;
  let brandId: string;
  /** Shop pages asked to render again. */
  const refreshed: string[] = [];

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
    Object.assign(res, {
      revalidate: async (path: string) => {
        refreshed.push(path);
      },
    });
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
      placeholder: body.data.placeholderIds[0] as string,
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

  const approved = async (id: string) => {
    const { status, body } = await approve(id);
    expect([status, body.data?.reason]).toEqual([200, undefined]);
  };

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
    await prisma.brand.deleteMany({
      where: { name: `${PREFIX} New Brand` },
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
          slug: 'newproduct-shelf',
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

  it('creates the product only on approval', async () => {
    const price = await livePrice('Base');
    const { id, placeholder } = sent(
      await newProduct('Phone', {
        description: JSON.stringify({ en: 'Nice' }),
        price: `[${price.id}]`,
        isOutOfStock: 'true',
      }),
    );
    expect(await products()).toEqual([]);

    const cards = await call('approvals/item', {
      who: admin,
      method: 'GET',
      query: { itemType: 'product', id: placeholder },
    });
    const shown = JSON.stringify(cards.body.data);
    expect(shown).toContain(`${PREFIX} Brand`);
    expect(shown).toContain(`${PREFIX} Shelf`);
    expect(shown).toContain(`${PREFIX} Base ($10, 200 TMT)`);
    expect(shown).toContain('approvalWarningNoImage');

    await approved(id);
    const [made] = await products();
    expect(made).toMatchObject({
      slug: 'newproduct-phone',
      categoryId,
      brandId,
      description: JSON.stringify({ en: 'Nice' }),
      price: `[${price.id}]`,
      imgUrls: [],
    });
    expect(made.outOfStockAt).not.toBeNull();
    expect(
      await prisma.prices.findUniqueOrThrow({ where: { id: price.id } }),
    ).toMatchObject({ productId: made.id });
  });

  it('approves a new category, price and product in order', async () => {
    const category = await newCategory();
    const price = sent(
      await newPrice('Chain', { categoryId: category.placeholder }),
    );
    const product = sent(
      await newProduct('Chained', {
        categoryId: category.placeholder,
        price: `[${price.placeholder}]`,
        tags: JSON.stringify([`128 GB [${price.placeholder}]`]),
      }),
    );

    expect((await approve(product.id)).body.code).toBe('PARENT_NOT_APPROVED');
    await approved(category.id);
    expect((await approve(product.id)).body.code).toBe('PARENT_NOT_APPROVED');
    await approved(price.id);
    await approved(product.id);

    const [made] = await products();
    const row = await prisma.prices.findFirstOrThrow({
      where: { name: `${PREFIX} Chain` },
    });
    expect(made).toMatchObject({
      price: `[${row.id}]`,
      tags: [`128 GB [${row.id}]`],
      categoryId: row.categoryId,
    });
    expect(row.productId).toBe(made.id);
  });

  it('rejects the price and product along with their new category', async () => {
    const category = await newCategory();
    const price = sent(
      await newPrice('Orphan', { categoryId: category.placeholder }),
    );
    const product = sent(
      await newProduct('Orphan', {
        categoryId: category.placeholder,
        price: `[${price.placeholder}]`,
      }),
    );

    const rejected = await call('approvals/reject', {
      who: admin,
      body: { id: category.id, withChildren: true },
    });
    expect(rejected.status).toBe(200);
    expect(await statusOf(price.id)).toBe('REJECTED');
    expect(await statusOf(product.id)).toBe('REJECTED');
    expect(await products()).toEqual([]);
  });

  it('gives a price suggested for a waiting product to it', async () => {
    const product = sent(await newProduct('Owner'));
    const price = sent(
      await newPrice('Owned', { productId: product.placeholder }),
    );

    // Meant for that product: no other new one may take it.
    const taken = await newProduct('Thief', {
      price: `[${price.placeholder}]`,
    });
    expect(taken.body.message).toBe('priceTakenByAnotherProduct');

    expect((await approve(price.id)).body.code).toBe('PARENT_NOT_APPROVED');
    await approved(product.id);
    await approved(price.id);
    const [made] = await products();
    expect(
      await prisma.prices.findFirstOrThrow({
        where: { name: `${PREFIX} Owned` },
      }),
    ).toMatchObject({ productId: made.id });
  });

  it('refuses a name or price that is taken or waiting', async () => {
    sent(await newProduct('Twice'));
    for (const who of [helper, other]) {
      const again = await newProduct('twice', {}, who);
      expect([again.status, again.body.code]).toEqual([409, 'SUGGESTION_HELD']);
    }

    const price = sent(await newPrice('Shared'));
    sent(await newProduct('First', { price: `[${price.placeholder}]` }));
    const second = await newProduct('Second', {
      price: `[${price.placeholder}]`,
    });
    expect(second.body.code).toBe('SUGGESTION_HELD');

    const owned = await livePrice('Used');
    await prisma.product.create({
      data: {
        name: JSON.stringify({ en: `${PREFIX} Live` }),
        slug: 'newproduct-live',
        categoryId,
        brandId,
        prices: { connect: { id: owned.id } },
      },
    });
    const live = await newProduct('Live');
    expect(live.body.message).toBe('duplicateProductError');
    const used = await newProduct('Greedy', { price: `[${owned.id}]` });
    expect(used.body.message).toBe('priceTakenByAnotherProduct');
  });

  it('checks the name and price again at approval', async () => {
    const price = await livePrice('Late');
    const named = sent(await newProduct('Race'));
    const priced = sent(await newProduct('Racing', { price: `[${price.id}]` }));
    const owner = await prisma.product.create({
      data: {
        name: JSON.stringify({ en: `${PREFIX} Race` }),
        slug: 'newproduct-race',
        categoryId,
      },
    });
    await prisma.prices.update({
      where: { id: price.id },
      data: { productId: owner.id },
    });

    expect((await approve(named.id)).body.data.reason).toBe(
      'duplicateProductError',
    );
    expect((await approve(priced.id)).body.data.reason).toBe(
      'priceTakenByAnotherProduct',
    );
    expect(await products()).toHaveLength(1);
  });

  it('refuses the recommended list and bad pictures whole', async () => {
    const refused = [
      await call('product', {
        form: productForm('Misnamed'),
        file: 'cover',
      }),
      await newProduct('Dropping', { deleteImageUrls: '["/a.jpg"]' }),
      await newProduct('Starred', { isRecommended: 'true' }),
    ];
    refused.forEach(({ status, body }) =>
      expect([status, body.code]).toEqual([403, 'HELPER_NEEDS_APPROVAL']),
    );
    const broken = await call('product', {
      form: productForm('Broken'),
      file: 'imageUrl0',
    });
    expect(broken.body.code).toBe('SUGGESTION_INVALID');
    const local = await newProduct('Local', { imageUrls: '["/etc/passwd"]' });
    expect(local.body.message).toBe('Picture not found');
    const nameless = await newProduct('x', { name: '{}' });
    expect(nameless.body.message).toBe('englishNameRequired');
    const unpriced = await newProduct('Ghost', { price: '[missing]' });
    expect(unpriced.body.message).toBe('Price not found');
    expect(await prisma.suggestion.count()).toBe(0);
    expect(await products()).toEqual([]);
  });

  /** Everything a new-thing request could have written to the shop. */
  const liveShop = async () => ({
    categories: await prisma.category.findMany({ orderBy: { id: 'asc' } }),
    brands: await prisma.brand.findMany({ orderBy: { id: 'asc' } }),
    prices: await prisma.prices.findMany({ orderBy: { id: 'asc' } }),
    products: await prisma.product.findMany({ orderBy: { id: 'asc' } }),
  });

  /**
   * The requests in the order the admin screens make them: the categories
   * page, "add price" on update prices, then the product dialog, whose brand
   * box creates the brand first.
   */
  const suggestChain = async () => {
    const before = await liveShop();
    const unchanged = async () => expect(await liveShop()).toEqual(before);

    const category = await newCategory();
    await unchanged();
    const price = sent(
      await newPrice('Screen', {
        categoryId: category.placeholder,
        dollarRateId: null,
      }),
    );
    await unchanged();
    const brand = sent(
      await call('brand', { body: { name: `${PREFIX} New Brand` } }),
    );
    await unchanged();
    const product = sent(
      await newProduct('Screen', {
        categoryId: category.placeholder,
        brandId: brand.placeholder,
        price: `[${price.placeholder}]`,
        tags: JSON.stringify([`64 GB [${price.placeholder}]`]),
        videoUrls: '[]',
      }),
    );
    await unchanged();
    return { category, price, brand, product, unchanged };
  };

  it('approves a whole new chain at once and refreshes its pages', async () => {
    const { category, price, brand, product } = await suggestChain();
    refreshed.length = 0;

    const { status, body } = await call('approvals/bulk', {
      who: admin,
      body: {
        ids: [product.id, price.id, brand.id, category.id],
        action: 'approve',
      },
    });

    expect(status).toBe(200);
    expect(body.data.results.map((r: { ok: boolean }) => r.ok)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    const [made] = await products();
    const row = await prisma.prices.findFirstOrThrow({
      where: { name: `${PREFIX} Screen` },
    });
    const shelf = await prisma.category.findFirstOrThrow({
      where: { name: { contains: `${PREFIX} Category` } },
    });
    expect(made).toMatchObject({
      categoryId: shelf.id,
      price: `[${row.id}]`,
      tags: [`64 GB [${row.id}]`],
      imgUrls: [],
    });
    expect(row).toMatchObject({ categoryId: shelf.id, productId: made.id });
    await vi.waitFor(() => {
      const paths = refreshed.join(' ');
      expect(paths).toContain(`/product/${made.slug}`);
      expect(paths).toContain(`/category/${shelf.slug}`);
      expect(paths).toContain(`/product-category/${shelf.slug}`);
    });
  });

  it('leaves nothing behind when the new category is rejected', async () => {
    const { category, price, product, unchanged } = await suggestChain();

    const warned = await call('approvals/reject', {
      who: admin,
      body: { id: category.id },
    });
    expect(warned.body.code).toBe('HAS_WAITING_CHILDREN');
    expect(warned.body.data.waitingChildren).toBe(2);

    const rejected = await call('approvals/reject', {
      who: admin,
      body: { id: category.id, withChildren: true },
    });
    expect(rejected.status).toBe(200);
    expect(await statusOf(price.id)).toBe('REJECTED');
    expect(await statusOf(product.id)).toBe('REJECTED');
    await unchanged();
  });
});
