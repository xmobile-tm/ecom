import { categorySiblingOrderBy } from '@/lib/categoryHierarchy';
import { categoryLabel } from '@/lib/categoryActivity';
import {
  CATEGORY_NOT_FOUND,
  CATEGORY_PARENT_CYCLE,
  CATEGORY_SLUG_TAKEN,
  createCategory,
  editCategory,
  PARENT_CATEGORY_NOT_FOUND,
} from '@/lib/categoryWrites';
import dbClient from '@/lib/dbClient';
import { rateForPrice, recomputedPriceFields } from '@/lib/dollarRates';
import {
  jsonResult,
  productIdJson,
  productIdSchema,
  ToolContext,
  ToolDefinition,
  ToolError,
  ToolResult,
  VIA_MCP,
} from '@/lib/mcp/toolKit';
import {
  createPrice,
  deletePrice,
  pricesWhere,
  PriceEdit,
  SALE_PRICE_INVALID,
  updatePrices,
} from '@/lib/priceWrites';
import {
  whereActiveCategory,
  whereActiveProduct,
} from '@/lib/prismaActiveScope';
import { PRICE_TAKEN_MESSAGE } from '@/lib/productPriceLinks';
import {
  createProduct,
  editProduct,
  PRODUCT_NOT_FOUND,
  ProductEdit,
} from '@/lib/productWrites';
import { derivedDisplayFrom, salePriceOf } from '@/pages/lib/priceDisplay';
import { basePriceIdOf } from '@/pages/lib/saleVariant';
import { Prisma } from '@prisma/client';
import { z } from 'zod';

/**
 * The catalog tools: reading products, prices, categories and brands, and
 * one tool per kind of change, each behind its own scope so the admin who
 * connects an app decides which changes it may make. Every change goes
 * through the same code as the admin panel (`productWrites`, `priceWrites`,
 * `categoryWrites`), so the same checks, activity log and page refreshes
 * apply; its log entries carry `via: "mcp"`.
 */

// ---------------------------------------------------------------------------
// Text in five languages

const LOCALES = ['en', 'ru', 'tk', 'tr', 'ch'] as const;
type Locale = (typeof LOCALES)[number];
type LocaleText = Partial<Record<Locale, string>>;

/** The order the admin form writes them in, so stored values look alike. */
const STORED_ORDER: Locale[] = ['tk', 'ch', 'ru', 'en', 'tr'];

function localeTextSchema(max: number) {
  const text = z.string().trim().max(max).optional();
  return z
    .object({ en: text, ru: text, tk: text, tr: text, ch: text })
    .strict();
}

function localeTextJson(description: string) {
  return {
    type: 'object',
    description: `${description} Keys are languages: en English, ru Russian, tk Turkmen, tr Turkish, ch the Chärjew (Türkmenabat) dialect of Turkmen, which is not Chinese; leave ch out unless you can write that dialect.`,
    properties: {
      en: { type: 'string' },
      ru: { type: 'string' },
      tk: { type: 'string' },
      tr: { type: 'string' },
      ch: { type: 'string' },
    },
    additionalProperties: false,
  };
}

/**
 * A stored name or description: a JSON map of locale to text. An old row may
 * hold plain text instead, which every locale shows, so it reads as that text
 * in every language: an edit to one of them then leaves the others showing
 * what they showed before.
 */
export function parseLocaleText(raw: string | null | undefined): LocaleText {
  if (raw == null || raw.trim() === '') return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed != null &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed)
    ) {
      const map = parsed as Record<string, unknown>;
      const text: LocaleText = {};
      LOCALES.forEach((locale) => {
        const value = map[locale];
        if (typeof value === 'string' && value.trim() !== '') {
          text[locale] = value;
        }
      });
      return text;
    }
  } catch {
    // Plain text, below.
  }
  return Object.fromEntries(LOCALES.map((locale) => [locale, raw]));
}

/** `change` over `current`: a language given empty is removed. */
export function mergeLocaleText(
  current: LocaleText,
  change: LocaleText,
): LocaleText {
  const next: LocaleText = { ...current };
  LOCALES.forEach((locale) => {
    const value = change[locale];
    if (value === undefined) return;
    if (value === '') delete next[locale];
    else next[locale] = value;
  });
  return next;
}

export function storedLocaleText(text: LocaleText): string {
  const ordered: LocaleText = {};
  STORED_ORDER.forEach((locale) => {
    if (text[locale]) ordered[locale] = text[locale];
  });
  return JSON.stringify(ordered);
}

const hasAnyText = (text: LocaleText) =>
  LOCALES.some((locale) => text[locale] != null && text[locale] !== '');

const sameLocaleText = (a: LocaleText, b: LocaleText) =>
  LOCALES.every((locale) => (a[locale] ?? '') === (b[locale] ?? ''));

/** A change that names at least one language (an empty one removes it). */
const namesALanguage = (text: LocaleText | null | undefined) =>
  text != null && Object.keys(text).length > 0;

// ---------------------------------------------------------------------------
// Shared pieces

const idSchema = z.string().trim().min(1).max(100);
const idJson = (description: string) => ({ type: 'string', description });

/**
 * The admin panel answers a refused change with a message for its own UI,
 * often an i18n key. These say the same to the AI, with what to do next.
 */
const REFUSALS: Record<string, string> = {
  englishNameRequired:
    'An English name (name.en) is required: the page address is made from it.',
  invalidSlugError:
    'The English name has no letters or digits to make a page address from. Use a different English name.',
  slugTooLongError:
    'The English name is too long to make a page address from (80 characters at most). Shorten it.',
  duplicateProductError:
    'Another product already has an English name that makes the same page address. Use a different English name, or find that product with search_products.',
  brandRequired: 'A brand is required. Find its id with list_brands.',
  brandNotFound: 'No brand with this id. Find it with list_brands.',
  [CATEGORY_NOT_FOUND]:
    'No category with this id. Find it with list_categories.',
  [PARENT_CATEGORY_NOT_FOUND]:
    'No category with this id. Find it with list_categories.',
  [CATEGORY_PARENT_CYCLE]:
    'A category cannot go inside itself or one of its subcategories.',
  [PRODUCT_NOT_FOUND]:
    'No product with this id. Use search_products to find it.',
  [PRICE_TAKEN_MESSAGE]:
    'That price belongs to another product. Create a price for this product with create_price instead.',
  [SALE_PRICE_INVALID]:
    'salePriceTmt must be a number above zero and below the price shown in manat.',
  [CATEGORY_SLUG_TAKEN]:
    'A category with this English name, or one that makes the same page address, already exists. Use a different English name, or find it with list_categories.',
};

function refused(message: string | undefined): never {
  throw new ToolError(
    (message != null ? REFUSALS[message] ?? message : null) ??
      'The xmobile server refused this change. Nothing was changed.',
  );
}

/**
 * Runs a read that follows a change already saved. If it fails, the AI is
 * told the change landed, so it doesn't make it a second time.
 */
async function afterWrite<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    console.error('[mcp] reading back a saved change failed:', error);
    throw new ToolError(
      "The change was saved, but the xmobile server couldn't load the result. Don't make the change again: look it up with get_product, search_prices or list_categories.",
    );
  }
}

/** A tool that changes nothing because the site already matches. */
const unchanged = (message: string, structured: Record<string, unknown>) =>
  jsonResult(`Nothing to change: ${message}`, structured);

const actorOf = (ctx: ToolContext) => ({
  userId: ctx.principal.userId,
  activityMeta: VIA_MCP,
});

const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const creates = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};
const overwrites = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

function invocation(invoking: string, invoked: string) {
  return {
    'openai/toolInvocation/invoking': invoking,
    'openai/toolInvocation/invoked': invoked,
  };
}

/** Every active category with its path from the top, e.g. "Phones > Apple". */
async function categoryIndex() {
  const rows = await dbClient.category.findMany({
    where: whereActiveCategory,
    select: { id: true, name: true, predecessorId: true },
    orderBy: categorySiblingOrderBy,
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const path = (id: string | null | undefined): string | null => {
    const parts: string[] = [];
    let current = id != null ? byId.get(id) : undefined;
    // A depth cap, in case a cycle ever slips into the data.
    for (let depth = 0; current != null && depth < 20; depth += 1) {
      parts.unshift(categoryLabel(current.name));
      current =
        current.predecessorId != null
          ? byId.get(current.predecessorId)
          : undefined;
    }
    return parts.length > 0 ? parts.join(' > ') : null;
  };
  return { rows, path };
}

async function activeCategory(categoryId: string) {
  const category = await dbClient.category.findFirst({
    where: { id: categoryId, ...whereActiveCategory },
    select: { id: true },
  });
  if (category == null) refused(CATEGORY_NOT_FOUND);
}

/**
 * The path from the top of each of these categories, e.g. "Phones > Apple",
 * by walking up from them in one query rather than loading every category.
 * As in `categoryIndex`, a deleted category ends the path, and the walk stops
 * at 20 levels in case a cycle ever slips into the data.
 */
async function categoryPaths(
  ids: (string | null | undefined)[],
): Promise<(id: string | null | undefined) => string | null> {
  const wanted = [...new Set(ids.filter((id): id is string => id != null))];
  const rows =
    wanted.length === 0
      ? []
      : await dbClient.$queryRaw<
          { start: string; name: string; depth: number }[]
        >(Prisma.sql`
          WITH RECURSIVE up AS (
            SELECT c."id", c."name", c."predecessorId", c."id" AS "start", 0 AS "depth"
            FROM "Category" c
            WHERE c."id" IN (${Prisma.join(wanted)}) AND c."deletedAt" IS NULL
            UNION ALL
            SELECT p."id", p."name", p."predecessorId", up."start", up."depth" + 1
            FROM "Category" p
            JOIN up ON p."id" = up."predecessorId"
            WHERE p."deletedAt" IS NULL AND up."depth" < 19
          )
          SELECT "start", "name", "depth" FROM up
        `);
  const paths = new Map<string, string>();
  wanted.forEach((id) => {
    const names = rows
      .filter((row) => row.start === id)
      .sort((a, b) => b.depth - a.depth)
      .map((row) => categoryLabel(row.name));
    if (names.length > 0) paths.set(id, names.join(' > '));
  });
  return (id) => (id != null ? paths.get(id) ?? null : null);
}

const productSelect = {
  id: true,
  slug: true,
  name: true,
  description: true,
  categoryId: true,
  brandId: true,
  price: true,
  imgUrls: true,
  outOfStockAt: true,
  brand: { select: { name: true } },
} satisfies Prisma.ProductSelect;

type ProductRow = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

async function activeProduct(productId: string): Promise<ProductRow> {
  const product = await dbClient.product.findFirst({
    where: { id: productId, ...whereActiveProduct },
    select: productSelect,
  });
  if (product == null) refused(PRODUCT_NOT_FOUND);
  return product;
}

function productView(ctx: ToolContext, product: ProductRow) {
  return {
    productId: product.id,
    name: parseLocaleText(product.name),
    description: parseLocaleText(product.description),
    categoryId: product.categoryId,
    brandId: product.brandId,
    brand: product.brand?.name ?? null,
    basePriceId: basePriceIdOf(product.price) ?? product.price,
    imageCount: product.imgUrls.length,
    outOfStock: product.outOfStockAt != null,
    pageUrl: `${ctx.origin}/product/${encodeURIComponent(product.slug)}`,
  };
}

/** A product as it is after a saved change, for the tool's reply. */
const productSummary = (ctx: ToolContext, productId: string) =>
  afterWrite(async () =>
    productView(
      ctx,
      await dbClient.product.findUniqueOrThrow({
        where: { id: productId },
        select: productSelect,
      }),
    ),
  );

const priceSelect = {
  id: true,
  name: true,
  price: true,
  priceInTmt: true,
  displayPriceTmt: true,
  salePriceTmt: true,
  outOfStockAt: true,
  categoryId: true,
  dollarRateId: true,
  productId: true,
  product: { select: { name: true } },
} satisfies Prisma.PricesSelect;

type PriceRow = Prisma.PricesGetPayload<{ select: typeof priceSelect }>;

function priceView(row: PriceRow) {
  return {
    priceId: row.id,
    name: row.name,
    priceUsd: row.price,
    priceTmt: row.priceInTmt,
    shownPriceTmt: row.displayPriceTmt ?? row.priceInTmt,
    salePriceTmt: row.salePriceTmt,
    outOfStock: row.outOfStockAt != null,
    categoryId: row.categoryId,
    dollarRateId: row.dollarRateId,
    productId: row.productId,
    productName: row.product != null ? categoryLabel(row.product.name) : null,
  };
}

const priceRow = (priceId: string) =>
  dbClient.prices.findUnique({ where: { id: priceId }, select: priceSelect });

async function priceById(priceId: string): Promise<PriceRow> {
  const row = await priceRow(priceId);
  if (row == null) {
    throw new ToolError(
      'No price with this id. Find it with search_prices or get_product.',
    );
  }
  return row;
}

/**
 * The manat figures for a dollar amount at a price's rate. A `requested` rate
 * is one the AI chose, which must be one `list_dollar_rates` shows. A price's
 * `stored` rate is used as `/api/prices` uses it: the default stands in for
 * one that isn't a manat rate (any more).
 */
async function manatFor(
  usd: number,
  rateId: { requested: number | null } | { stored: number | null },
) {
  const rates = await dbClient.dollarRate.findMany({
    where: { currency: 'TMT' },
  });
  const dollarRateId = 'requested' in rateId ? rateId.requested : rateId.stored;
  if (
    'requested' in rateId &&
    dollarRateId != null &&
    !rates.some((rate) => rate.id === dollarRateId)
  ) {
    throw new ToolError(
      'No dollar rate with this id. Find it with list_dollar_rates.',
    );
  }
  const rate = rateForPrice({ dollarRateId }, rates);
  const fields =
    rate != null ? recomputedPriceFields(String(usd), rate.rate) : null;
  if (fields == null) {
    throw new ToolError(
      'No dollar rate is set up on xmobile, so a manat price cannot be worked out. Set one up in the xmobile admin first.',
    );
  }
  return fields;
}

// ---------------------------------------------------------------------------
// Arguments

const listImagelessArgs = z
  .object({
    limit: z.number().int().min(1).max(50).optional(),
    offset: z.number().int().min(0).max(100_000).optional(),
  })
  .strict();

const getProductArgs = z.object({ productId: productIdSchema }).strict();

const searchPricesArgs = z
  .object({
    query: z.string().trim().min(1).max(200).optional(),
    productId: productIdSchema.optional(),
    unassignedOnly: z.boolean().optional(),
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strict();

const noArgs = z.object({}).strict();

const createProductArgs = z
  .object({
    name: localeTextSchema(200),
    categoryId: idSchema,
    brandId: idSchema,
    description: localeTextSchema(5000).optional(),
    basePriceId: idSchema.optional(),
  })
  .strict();

const updateProductArgs = z
  .object({
    productId: productIdSchema,
    name: localeTextSchema(200).optional(),
    brandId: idSchema.optional(),
    basePriceId: idSchema.nullable().optional(),
  })
  .strict()
  .refine(
    (args) =>
      namesALanguage(args.name) ||
      args.brandId != null ||
      args.basePriceId !== undefined,
    {
      message:
        'Give at least one of name (with at least one language), brandId or basePriceId',
    },
  );

const descriptionArgs = z
  .object({
    productId: productIdSchema,
    description: localeTextSchema(5000),
  })
  .strict()
  .refine((args) => namesALanguage(args.description), {
    message: 'Give at least one language',
    path: ['description'],
  });

const changeCategoryArgs = z
  .object({ productId: productIdSchema, categoryId: idSchema })
  .strict();

/**
 * An amount in dollars or manat, rounded to cents so it is stored as plain
 * decimal text: `0.1 + 0.2` as "0.3", never "0.30000000000000004" or "1e-7".
 */
const money = z
  .number()
  .min(0.01)
  .max(100_000_000)
  .transform((amount) => Math.round(amount * 100) / 100);

const createPriceArgs = z
  .object({
    name: z.string().trim().min(1).max(200),
    priceUsd: money,
    productId: productIdSchema.optional(),
    categoryId: idSchema.optional(),
    dollarRateId: z.number().int().positive().optional(),
    salePriceTmt: money.optional(),
  })
  .strict();

const updatePriceArgs = z
  .object({
    priceId: idSchema,
    name: z.string().trim().min(1).max(200).optional(),
    priceUsd: money.optional(),
    shownPriceTmt: money.optional(),
    salePriceTmt: money.nullable().optional(),
    isOutOfStock: z.boolean().optional(),
  })
  .strict()
  .refine(
    (args) =>
      args.name != null ||
      args.priceUsd != null ||
      args.shownPriceTmt != null ||
      args.salePriceTmt !== undefined ||
      args.isOutOfStock != null,
    {
      message:
        'Give at least one of name, priceUsd, shownPriceTmt, salePriceTmt or isOutOfStock',
    },
  );

const priceIdArgs = z.object({ priceId: idSchema }).strict();

const createCategoryArgs = z.object({ name: localeTextSchema(200) }).strict();

const renameCategoryArgs = z
  .object({ categoryId: idSchema, name: localeTextSchema(200) })
  .strict()
  .refine((args) => namesALanguage(args.name), {
    message: 'Give at least one language',
    path: ['name'],
  });

const addSubcategoryArgs = z
  .object({ parentCategoryId: idSchema, name: localeTextSchema(200) })
  .strict();

const nameJson = localeTextJson(
  'The name in each language. English (en) is required: the page address is made from it. Give Russian (ru) and Turkmen (tk) too when you can.',
);

// ---------------------------------------------------------------------------
// Tools

async function createdCategoryResult(
  data: {
    id: string;
    slug: string;
    name: string;
    predecessorId: string | null;
  },
  message: string,
): Promise<ToolResult> {
  const path = await afterWrite(() => categoryPaths([data.id]));
  return jsonResult(message, {
    categoryId: data.id,
    slug: data.slug,
    name: parseLocaleText(data.name),
    parentId: data.predecessorId,
    path: path(data.id),
  });
}

export const catalogTools: ToolDefinition[] = [
  {
    name: 'list_products_without_images',
    title: 'List products without images',
    description:
      "List products that have no images. The shop hides a product until it has one, so these are the products customers can't see yet. Newest first.",
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          description: 'At most this many results (default 20).',
        },
        offset: {
          type: 'integer',
          minimum: 0,
          description: 'Skip this many, to page through a long list.',
        },
      },
      additionalProperties: false,
    },
    annotations: readOnly,
    meta: invocation('Finding products without images…', 'Found products'),
    parse: (args) => listImagelessArgs.parse(args),
    run: async (ctx, { limit, offset }: z.infer<typeof listImagelessArgs>) => {
      const where: Prisma.ProductWhereInput = {
        ...whereActiveProduct,
        imgUrls: { isEmpty: true },
      };
      const [total, products] = await Promise.all([
        dbClient.product.count({ where }),
        dbClient.product.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: offset ?? 0,
          take: limit ?? 20,
          select: {
            id: true,
            slug: true,
            name: true,
            outOfStockAt: true,
            createdAt: true,
            brand: { select: { name: true } },
            categories: { select: { name: true } },
          },
        }),
      ]);
      const results = products.map((product) => ({
        productId: product.id,
        name: categoryLabel(product.name),
        brand: product.brand?.name ?? null,
        category: categoryLabel(product.categories?.name),
        outOfStock: product.outOfStockAt != null,
        createdAt: product.createdAt.toISOString(),
        pageUrl: `${ctx.origin}/product/${encodeURIComponent(product.slug)}`,
      }));
      return jsonResult(
        total === 0
          ? 'Every product has at least one image.'
          : `${total} product(s) have no images; ${results.length} listed here.`,
        { total, offset: offset ?? 0, results },
      );
    },
  },
  {
    name: 'get_product',
    title: 'Get product details',
    description:
      "A product's name and description in every language, its category, brand, main price and the prices it owns. Use it before changing a product.",
    inputSchema: {
      type: 'object',
      properties: { productId: productIdJson },
      required: ['productId'],
      additionalProperties: false,
    },
    annotations: readOnly,
    meta: invocation('Loading the product…', 'Loaded the product'),
    parse: (args) => getProductArgs.parse(args),
    run: async (ctx, { productId }: z.infer<typeof getProductArgs>) => {
      const product = productView(ctx, await activeProduct(productId));
      const [owned, basePrice, path] = await Promise.all([
        dbClient.prices.findMany({
          where: { productId },
          select: priceSelect,
          orderBy: { name: 'asc' },
        }),
        product.basePriceId != null ? priceRow(product.basePriceId) : null,
        categoryPaths([product.categoryId]),
      ]);
      return jsonResult(`Product "${product.name.en ?? productId}".`, {
        ...product,
        category: path(product.categoryId),
        basePrice: basePrice != null ? priceView(basePrice) : null,
        prices: owned.map(priceView),
      });
    },
  },
  {
    name: 'list_categories',
    title: 'List categories',
    description:
      'Every category, with its id, parent and path from the top (e.g. "Phones > Apple"). Products go into categories; prices may name one too.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: readOnly,
    meta: invocation('Loading categories…', 'Loaded categories'),
    parse: (args) => noArgs.parse(args ?? {}),
    run: async () => {
      const { rows, path } = await categoryIndex();
      const categories = rows.map((row) => ({
        categoryId: row.id,
        name: categoryLabel(row.name),
        names: parseLocaleText(row.name),
        parentId: row.predecessorId,
        path: path(row.id),
      }));
      return jsonResult(`${categories.length} categories.`, { categories });
    },
  },
  {
    name: 'list_brands',
    title: 'List brands',
    description: 'Every brand, with the id that products refer to.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: readOnly,
    meta: invocation('Loading brands…', 'Loaded brands'),
    parse: (args) => noArgs.parse(args ?? {}),
    run: async () => {
      const brands = await dbClient.brand.findMany({
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true },
      });
      return jsonResult(`${brands.length} brands.`, {
        brands: brands.map((brand) => ({
          brandId: brand.id,
          name: brand.name,
        })),
      });
    },
  },
  {
    name: 'list_dollar_rates',
    title: 'List dollar rates',
    description:
      'The dollar-to-manat rates prices are converted with. A price without a rate uses the default one.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: readOnly,
    meta: invocation('Loading rates…', 'Loaded rates'),
    parse: (args) => noArgs.parse(args ?? {}),
    run: async () => {
      const rates = await dbClient.dollarRate.findMany({
        where: { currency: 'TMT' },
        orderBy: { id: 'asc' },
      });
      return jsonResult(`${rates.length} rate(s).`, {
        rates: rates.map((rate) => ({
          dollarRateId: rate.id,
          name: rate.name,
          rate: rate.rate,
          isDefault: rate.isDefault,
        })),
      });
    },
  },
  {
    name: 'search_prices',
    title: 'Search prices',
    description:
      'Find price rows by name or amount, or the ones a product owns. A price has a dollar amount and the manat figures worked out from it, and belongs to at most one product.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words or an amount to find.' },
        productId: {
          type: 'string',
          description: 'Only the prices this product owns.',
        },
        unassignedOnly: {
          type: 'boolean',
          description: 'Only prices no product owns yet.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          description: 'At most this many results (default 20).',
        },
      },
      additionalProperties: false,
    },
    annotations: readOnly,
    meta: invocation('Searching prices…', 'Found prices'),
    parse: (args) => searchPricesArgs.parse(args),
    run: async (
      _ctx,
      {
        query,
        productId,
        unassignedOnly,
        limit,
      }: z.infer<typeof searchPricesArgs>,
    ) => {
      const rows = await dbClient.prices.findMany({
        where: pricesWhere({
          productId,
          unassigned: unassignedOnly === true ? 'true' : undefined,
          searchKeyword: query,
        }),
        orderBy: { name: 'asc' },
        take: limit ?? 20,
        select: priceSelect,
      });
      return jsonResult(
        rows.length === 0
          ? 'No prices matched.'
          : `${rows.length} price(s) found.`,
        { results: rows.map(priceView) },
      );
    },
  },
  {
    name: 'create_product',
    scope: 'catalog.products.create',
    title: 'Create product',
    description:
      'Create a product on the live site. It starts without images, so the shop hides it until one is added. Find the category with list_categories and the brand with list_brands. A main price is optional: create it with create_price first and pass its id, or set it later with update_product.',
    inputSchema: {
      type: 'object',
      properties: {
        name: nameJson,
        categoryId: idJson('The category id from list_categories.'),
        brandId: idJson('The brand id from list_brands.'),
        description: localeTextJson('The description in each language.'),
        basePriceId: idJson(
          'A price id (from create_price or search_prices) to show as its main price. It must not belong to another product.',
        ),
      },
      required: ['name', 'categoryId', 'brandId'],
      additionalProperties: false,
    },
    annotations: creates,
    meta: invocation('Creating the product…', 'Product created'),
    parse: (args) => createProductArgs.parse(args),
    run: async (ctx, args: z.infer<typeof createProductArgs>) => {
      if (args.basePriceId != null) await priceById(args.basePriceId);
      const description =
        args.description != null && hasAnyText(args.description)
          ? storedLocaleText(args.description)
          : undefined;
      const result = await createProduct(
        actorOf(ctx),
        {
          name: storedLocaleText(args.name),
          categoryId: args.categoryId,
          brandId: args.brandId,
          description,
          tags: [],
          videoUrls: [],
          imgUrls: [],
          price: args.basePriceId != null ? `[${args.basePriceId}]` : null,
          isOutOfStock: false,
          isRecommended: false,
        },
        ctx.res,
      );
      if (!result.success || result.data == null) refused(result.message);
      return jsonResult(
        'Product created. It has no images yet, so the shop hides it until one is added.',
        await productSummary(ctx, result.data.id),
      );
    },
  },
  {
    name: 'update_product',
    scope: 'catalog.products.edit',
    title: 'Edit product',
    description:
      "Change a product's name, brand or main price. Name languages you leave out stay as they are; an empty one is removed (English can't be). The page address doesn't change with the name.",
    inputSchema: {
      type: 'object',
      properties: {
        productId: productIdJson,
        name: localeTextJson('Only the languages to change.'),
        brandId: idJson('The brand id from list_brands.'),
        basePriceId: {
          type: ['string', 'null'],
          description:
            'A price id to show as its main price, or null for none. It must not belong to another product.',
        },
      },
      required: ['productId'],
      additionalProperties: false,
    },
    annotations: overwrites,
    meta: invocation('Saving the product…', 'Product saved'),
    parse: (args) => updateProductArgs.parse(args),
    run: async (ctx, args: z.infer<typeof updateProductArgs>) => {
      const product = await activeProduct(args.productId);
      const edit: ProductEdit = {};
      if (namesALanguage(args.name)) {
        const current = parseLocaleText(product.name);
        const name = mergeLocaleText(current, args.name!);
        if (!name.en) refused('englishNameRequired');
        if (!sameLocaleText(name, current)) edit.name = storedLocaleText(name);
      }
      if (args.brandId != null && args.brandId !== product.brandId) {
        edit.brandId = args.brandId;
      }
      if (
        args.basePriceId !== undefined &&
        args.basePriceId !== (basePriceIdOf(product.price) ?? product.price)
      ) {
        if (args.basePriceId != null) await priceById(args.basePriceId);
        edit.price = args.basePriceId != null ? `[${args.basePriceId}]` : null;
      }
      if (Object.keys(edit).length === 0) {
        return unchanged(
          'the product already has this name, brand and main price.',
          productView(ctx, product),
        );
      }
      const result = await editProduct(actorOf(ctx), product.id, edit, ctx.res);
      if (!result.success) refused(result.message);
      return jsonResult(
        'Product saved. Its page refreshes within a minute.',
        await productSummary(ctx, product.id),
      );
    },
  },
  {
    name: 'update_product_description',
    scope: 'catalog.products.description',
    title: 'Write product description',
    description:
      "Write or change a product's description. Languages you leave out stay as they are; an empty one is removed.",
    inputSchema: {
      type: 'object',
      properties: {
        productId: productIdJson,
        description: localeTextJson('Only the languages to write or change.'),
      },
      required: ['productId', 'description'],
      additionalProperties: false,
    },
    annotations: overwrites,
    meta: invocation('Saving the description…', 'Description saved'),
    parse: (args) => descriptionArgs.parse(args),
    run: async (ctx, args: z.infer<typeof descriptionArgs>) => {
      const product = await activeProduct(args.productId);
      const current = parseLocaleText(product.description);
      const description = mergeLocaleText(current, args.description);
      if (sameLocaleText(description, current)) {
        return unchanged(
          'the product already has this description.',
          productView(ctx, product),
        );
      }
      const result = await editProduct(
        actorOf(ctx),
        product.id,
        {
          description: hasAnyText(description)
            ? storedLocaleText(description)
            : null,
        },
        ctx.res,
      );
      if (!result.success) refused(result.message);
      return jsonResult(
        'Description saved. The product page refreshes within a minute.',
        await productSummary(ctx, product.id),
      );
    },
  },
  {
    name: 'change_product_category',
    scope: 'catalog.products.category',
    title: 'Move product to another category',
    description:
      'Move a product into another category. Find the category id with list_categories.',
    inputSchema: {
      type: 'object',
      properties: {
        productId: productIdJson,
        categoryId: idJson('The category id from list_categories.'),
      },
      required: ['productId', 'categoryId'],
      additionalProperties: false,
    },
    annotations: overwrites,
    meta: invocation('Moving the product…', 'Product moved'),
    parse: (args) => changeCategoryArgs.parse(args),
    run: async (ctx, args: z.infer<typeof changeCategoryArgs>) => {
      const product = await activeProduct(args.productId);
      if (product.categoryId === args.categoryId) {
        const path = await categoryPaths([args.categoryId]);
        return unchanged(
          `the product is already in ${path(args.categoryId)}.`,
          {
            ...productView(ctx, product),
            category: path(args.categoryId),
          },
        );
      }
      // editProduct refuses a category that doesn't exist or was deleted.
      const result = await editProduct(
        actorOf(ctx),
        product.id,
        { categoryId: args.categoryId },
        ctx.res,
      );
      if (!result.success) refused(result.message);
      const [summary, path] = await Promise.all([
        productSummary(ctx, product.id),
        afterWrite(() => categoryPaths([product.categoryId, args.categoryId])),
      ]);
      return jsonResult(
        `Moved from ${path(product.categoryId) ?? 'its old category'} to ${path(args.categoryId)}.`,
        { ...summary, category: path(args.categoryId) },
      );
    },
  },
  {
    name: 'create_price',
    scope: 'catalog.prices.create',
    title: 'Create price',
    description:
      "Create a price row from a dollar amount; the manat figures are worked out at its dollar rate (the default one unless dollarRateId is given). With productId it belongs to that product; to show it as the product's main price, pass its id to update_product as basePriceId.",
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'What it prices, e.g. "iPhone 16 Pro 256GB".',
        },
        priceUsd: { type: 'number', description: 'The price in US dollars.' },
        productId: {
          type: 'string',
          description: 'The product it belongs to (from search_products).',
        },
        categoryId: idJson('Optional category id from list_categories.'),
        dollarRateId: {
          type: 'integer',
          description:
            'A rate id from list_dollar_rates. Omit for the default.',
        },
        salePriceTmt: {
          type: 'number',
          description:
            'A sale price in manat, below the regular one. Omit for no sale.',
        },
      },
      required: ['name', 'priceUsd'],
      additionalProperties: false,
    },
    annotations: creates,
    meta: invocation('Creating the price…', 'Price created'),
    parse: (args) => createPriceArgs.parse(args),
    run: async (ctx, args: z.infer<typeof createPriceArgs>) => {
      if (args.productId != null) await activeProduct(args.productId);
      if (args.categoryId != null) await activeCategory(args.categoryId);
      const manat = await manatFor(args.priceUsd, {
        requested: args.dollarRateId ?? null,
      });
      const { status, body } = await createPrice(
        ctx.principal.userId,
        {
          name: args.name,
          price: String(args.priceUsd),
          priceInTmt: manat.priceInTmt,
          displayPriceTmt: manat.displayPriceTmt,
          salePriceTmt:
            args.salePriceTmt != null ? String(args.salePriceTmt) : null,
          categoryId: args.categoryId ?? null,
          productId: args.productId ?? null,
          dollarRateId: args.dollarRateId ?? null,
        },
        ctx.res,
        VIA_MCP,
      );
      const created = body.data as { id: string } | undefined;
      if (status !== 200 || created == null) refused(body.message);
      return jsonResult(
        args.productId != null
          ? "Price created. To show it as the product's main price, pass its priceId to update_product as basePriceId."
          : 'Price created.',
        priceView(await afterWrite(() => priceById(created.id))),
      );
    },
  },
  {
    name: 'update_price',
    scope: 'catalog.prices.edit',
    title: 'Edit price',
    description:
      "Change a price's name, dollar amount, shown price, sale price or stock. A new dollar amount recomputes the manat figures at the price's rate, including the shown price unless shownPriceTmt is given too. salePriceTmt null ends a sale. Every product showing this price changes with it.",
    inputSchema: {
      type: 'object',
      properties: {
        priceId: idJson('The price id from search_prices or get_product.'),
        name: { type: 'string' },
        priceUsd: {
          type: 'number',
          description: 'The new price in US dollars.',
        },
        shownPriceTmt: {
          type: 'number',
          description:
            'The regular price customers see, in manat, set by hand (usually a round figure near the exact conversion). Omit to use the one worked out from the dollar amount.',
        },
        salePriceTmt: {
          type: ['number', 'null'],
          description:
            'A sale price in manat, below the regular one; null ends the sale.',
        },
        isOutOfStock: { type: 'boolean' },
      },
      required: ['priceId'],
      additionalProperties: false,
    },
    annotations: overwrites,
    meta: invocation('Saving the price…', 'Price saved'),
    parse: (args) => updatePriceArgs.parse(args),
    run: async (ctx, args: z.infer<typeof updatePriceArgs>) => {
      const current = await priceById(args.priceId);
      const edit: PriceEdit = { id: current.id };
      const notes: string[] = [];
      if (args.name != null) edit.name = args.name;
      if (args.priceUsd != null) {
        const manat = await manatFor(args.priceUsd, {
          stored: current.dollarRateId,
        });
        edit.price = String(args.priceUsd);
        edit.priceInTmt = manat.priceInTmt;
        edit.displayPriceTmt = manat.displayPriceTmt;
        // A shown price set by hand was set for the old amount, so it follows
        // the new one, as it does in the admin price list; the AI is told.
        const pinned =
          current.displayPriceTmt != null &&
          Number(current.displayPriceTmt) !==
            Number(derivedDisplayFrom(current.priceInTmt));
        if (pinned && args.shownPriceTmt == null) {
          notes.push(
            `Its shown price had been set by hand to ${current.displayPriceTmt} manat; it now follows the new dollar amount (${manat.displayPriceTmt} manat). To set it by hand, pass shownPriceTmt.`,
          );
        }
      }
      if (args.shownPriceTmt != null) {
        edit.displayPriceTmt = String(args.shownPriceTmt);
      }
      if (args.salePriceTmt !== undefined) {
        edit.salePriceTmt =
          args.salePriceTmt != null ? String(args.salePriceTmt) : null;
      } else if (salePriceOf(current) != null) {
        // updatePrices keeps a stored sale that a new price drops under (it
        // shows again if the price goes back up), but the AI would be told
        // "saved" while the sale quietly stops showing. It has to choose.
        const after = {
          priceInTmt: edit.priceInTmt ?? current.priceInTmt,
          displayPriceTmt:
            edit.displayPriceTmt !== undefined
              ? edit.displayPriceTmt
              : current.displayPriceTmt,
          salePriceTmt: current.salePriceTmt,
        };
        if (salePriceOf(after) == null) {
          throw new ToolError(
            `This price has a sale at ${current.salePriceTmt} manat, which would be at or above the new shown price (${after.displayPriceTmt ?? after.priceInTmt} manat), so the sale would stop showing. Nothing was changed. Pass salePriceTmt as well: a lower sale price, or null to end the sale.`,
          );
        }
      }
      if (args.isOutOfStock != null) edit.isOutOfStock = args.isOutOfStock;
      const { status, body } = await updatePrices(
        ctx.principal.userId,
        [edit],
        ctx.res,
        VIA_MCP,
      );
      if (status !== 200) refused(body.message);
      return jsonResult(
        [
          'Price saved. Product pages showing it refresh within a minute.',
          ...notes,
        ].join(' '),
        priceView(await afterWrite(() => priceById(current.id))),
      );
    },
  },
  {
    name: 'delete_price',
    scope: 'catalog.prices.delete',
    title: 'Delete price',
    description:
      "Delete a price row. This can't be undone. A product left with no price it can show is marked out of stock. Look at what uses it with get_product or search_prices first.",
    inputSchema: {
      type: 'object',
      properties: {
        priceId: idJson('The price id from search_prices or get_product.'),
      },
      required: ['priceId'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    meta: invocation('Deleting the price…', 'Price deleted'),
    parse: (args) => priceIdArgs.parse(args),
    run: async (ctx, { priceId }: z.infer<typeof priceIdArgs>) => {
      const price = await priceRow(priceId);
      // Idempotent: a repeated call finds the price gone, which is what it
      // was asked for, so it isn't an error.
      const gone = () =>
        jsonResult(
          'There is no price with this id, so nothing was deleted. It may have been deleted already; otherwise check the id with search_prices.',
          { priceId, deleted: false },
        );
      if (price == null) return gone();
      let result: Awaited<ReturnType<typeof deletePrice>>;
      try {
        result = await deletePrice(
          ctx.principal.userId,
          priceId,
          ctx.res,
          VIA_MCP,
        );
      } catch (error) {
        // Deleted by someone else since it was read.
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2025'
        ) {
          return gone();
        }
        throw error;
      }
      if (result.status !== 200) refused(result.body.message);
      const products = await afterWrite(() =>
        dbClient.product.findMany({
          where: { id: { in: result.productIds ?? [] }, ...whereActiveProduct },
          select: { id: true, name: true, outOfStockAt: true },
        }),
      );
      return jsonResult(
        products.length === 0
          ? 'Price deleted. No product used it.'
          : `Price deleted. ${products.length} product(s) used it; check their prices with get_product.`,
        {
          deleted: priceView(price),
          products: products.map((product) => ({
            productId: product.id,
            name: categoryLabel(product.name),
            outOfStock: product.outOfStockAt != null,
          })),
        },
      );
    },
  },
  {
    name: 'create_category',
    scope: 'catalog.categories.create',
    title: 'Create category',
    description:
      "Create a top-level category. For one inside another category, use add_subcategory. Check list_categories first so it isn't a duplicate.",
    inputSchema: {
      type: 'object',
      properties: { name: nameJson },
      required: ['name'],
      additionalProperties: false,
    },
    annotations: creates,
    meta: invocation('Creating the category…', 'Category created'),
    parse: (args) => createCategoryArgs.parse(args),
    run: async (ctx, { name }: z.infer<typeof createCategoryArgs>) => {
      const result = await createCategory(
        actorOf(ctx),
        { name: storedLocaleText(name), predecessorId: null },
        ctx.res,
      );
      if (!result.success || result.data == null) refused(result.message);
      return createdCategoryResult(result.data, 'Category created.');
    },
  },
  {
    name: 'add_subcategory',
    scope: 'catalog.subcategories.create',
    title: 'Add subcategory',
    description:
      'Create a category inside another one. Find the parent with list_categories, and check it has no subcategory of that name already.',
    inputSchema: {
      type: 'object',
      properties: {
        parentCategoryId: idJson(
          'The parent category id from list_categories.',
        ),
        name: nameJson,
      },
      required: ['parentCategoryId', 'name'],
      additionalProperties: false,
    },
    annotations: creates,
    meta: invocation('Adding the subcategory…', 'Subcategory added'),
    parse: (args) => addSubcategoryArgs.parse(args),
    run: async (ctx, args: z.infer<typeof addSubcategoryArgs>) => {
      const result = await createCategory(
        actorOf(ctx),
        {
          name: storedLocaleText(args.name),
          predecessorId: args.parentCategoryId,
        },
        ctx.res,
      );
      if (!result.success || result.data == null) refused(result.message);
      return createdCategoryResult(result.data, 'Subcategory added.');
    },
  },
  {
    name: 'rename_category',
    scope: 'catalog.categories.rename',
    title: 'Rename category',
    description:
      "Change a category's name. Languages you leave out stay as they are; an empty one is removed (English can't be). The page address doesn't change. Find the category and its current names with list_categories.",
    inputSchema: {
      type: 'object',
      properties: {
        categoryId: idJson('The category id from list_categories.'),
        name: localeTextJson('Only the languages to change.'),
      },
      required: ['categoryId', 'name'],
      additionalProperties: false,
    },
    annotations: overwrites,
    meta: invocation('Renaming the category…', 'Category renamed'),
    parse: (args) => renameCategoryArgs.parse(args),
    run: async (ctx, args: z.infer<typeof renameCategoryArgs>) => {
      const category = await dbClient.category.findFirst({
        where: { id: args.categoryId, ...whereActiveCategory },
        select: { name: true },
      });
      if (category == null) refused(CATEGORY_NOT_FOUND);
      const current = parseLocaleText(category.name);
      const name = mergeLocaleText(current, args.name);
      if (!name.en) refused('englishNameRequired');
      if (sameLocaleText(name, current)) {
        const path = await categoryPaths([args.categoryId]);
        return unchanged('the category already has this name.', {
          categoryId: args.categoryId,
          name: current,
          path: path(args.categoryId),
        });
      }
      const result = await editCategory(
        actorOf(ctx),
        args.categoryId,
        { name: storedLocaleText(name) },
        ctx.res,
      );
      if (!result.success || result.data == null) refused(result.message);
      return createdCategoryResult(
        result.data,
        'Category renamed. Its pages refresh within a minute.',
      );
    },
  },
];
