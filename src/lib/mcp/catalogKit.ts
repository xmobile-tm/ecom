import { categorySiblingOrderBy } from '@/lib/categoryHierarchy';
import { categoryLabel } from '@/lib/categoryActivity';
import { BRAND_EXISTS } from '@/lib/brandWrites';
import {
  CATEGORY_HAS_ACTIVE_BANNER,
  CATEGORY_NOT_FOUND,
  CATEGORY_ORDER_STALE,
  CATEGORY_PARENT_CYCLE,
  CATEGORY_SLUG_TAKEN,
  PARENT_CATEGORY_NOT_FOUND,
} from '@/lib/categoryWrites';
import dbClient from '@/lib/dbClient';
import {
  jsonResult,
  ToolContext,
  ToolError,
  ToolResult,
  VIA_MCP,
} from '@/lib/mcp/toolKit';
import { SALE_PRICE_INVALID } from '@/lib/priceWrites';
import {
  whereActiveCategory,
  whereActiveProduct,
} from '@/lib/prismaActiveScope';
import { PRICE_TAKEN_MESSAGE } from '@/lib/productPriceLinks';
import {
  PRODUCT_HAS_ACTIVE_BANNER,
  PRODUCT_NOT_DELETED,
  PRODUCT_NOT_FOUND,
} from '@/lib/productWrites';
import {
  POPULAR_CATEGORIES_SECTION_MAX,
  POPULAR_ROOT_LIMIT_CODE,
} from '@/pages/lib/popularCategoriesLayout';
import { basePriceIdOf } from '@/pages/lib/saleVariant';
import { Prisma } from '@prisma/client';
import { z } from 'zod';

/**
 * What the catalog tools share: text in five languages, refusals the AI can
 * act on, the annotation presets, and how categories and products are read
 * and shown. The tools themselves are in `catalogTools.ts`,
 * `categoryTools.ts`, `productAdminTools.ts` and `brandTools.ts`.
 */

// ---------------------------------------------------------------------------
// Text in five languages

export const LOCALES = ['en', 'ru', 'tk', 'tr', 'ch'] as const;
export type Locale = (typeof LOCALES)[number];
export type LocaleText = Partial<Record<Locale, string>>;

/** The order the admin form writes them in, so stored values look alike. */
export const STORED_ORDER: Locale[] = ['tk', 'ch', 'ru', 'en', 'tr'];

export function localeTextSchema(max: number) {
  const text = z.string().trim().max(max).optional();
  return z
    .object({ en: text, ru: text, tk: text, tr: text, ch: text })
    .strict();
}

export function localeTextJson(description: string) {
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

export const hasAnyText = (text: LocaleText) =>
  LOCALES.some((locale) => text[locale] != null && text[locale] !== '');

export const sameLocaleText = (a: LocaleText, b: LocaleText) =>
  LOCALES.every((locale) => (a[locale] ?? '') === (b[locale] ?? ''));

/** A change that names at least one language (an empty one removes it). */
export const namesALanguage = (text: LocaleText | null | undefined) =>
  text != null && Object.keys(text).length > 0;

// ---------------------------------------------------------------------------
// Shared pieces

export const idSchema = z.string().trim().min(1).max(100);
export const idJson = (description: string) => ({
  type: 'string',
  description,
});

/**
 * The admin panel answers a refused change with a message for its own UI,
 * often an i18n key. These say the same to the AI, with what to do next.
 */
export const REFUSALS: Record<string, string> = {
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
  [CATEGORY_ORDER_STALE]:
    'categoryIds must list every category under that parent exactly once, and nothing else. Call get_category on the parent (or list_categories for the top level) for the current list.',
  [CATEGORY_HAS_ACTIVE_BANNER]:
    'An active promo banner on the home page leads into this category or one of its products, so it cannot be deleted. Ask the user to turn that banner off in the xmobile admin first.',
  [POPULAR_ROOT_LIMIT_CODE]: `At most ${POPULAR_CATEGORIES_SECTION_MAX} top-level categories can be popular. Ask the user which one to take off first.`,
  [PRODUCT_HAS_ACTIVE_BANNER]:
    'An active promo banner on the home page leads to this product, so it cannot be deleted. Ask the user to turn that banner off in the xmobile admin first.',
  [PRODUCT_NOT_DELETED]:
    'This product is not deleted, so there is nothing to restore.',
  [BRAND_EXISTS]:
    'A brand with this name already exists. Find it with list_brands.',
};

export function refused(message: string | undefined): never {
  throw new ToolError(
    (message != null ? REFUSALS[message] ?? message : null) ??
      'The xmobile server refused this change. Nothing was changed.',
  );
}

/**
 * Runs a read that follows a change already saved. If it fails, the AI is
 * told the change landed, so it doesn't make it a second time.
 */
export async function afterWrite<T>(read: () => Promise<T>): Promise<T> {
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
export const unchanged = (
  message: string,
  structured: Record<string, unknown>,
) => jsonResult(`Nothing to change: ${message}`, structured);

export const actorOf = (ctx: ToolContext) => ({
  userId: ctx.principal.userId,
  activityMeta: VIA_MCP,
});

export const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
export const creates = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};
export const destroys = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};
export const overwrites = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

export function invocation(invoking: string, invoked: string) {
  return {
    'openai/toolInvocation/invoking': invoking,
    'openai/toolInvocation/invoked': invoked,
  };
}

/** Every active category with its path from the top, e.g. "Phones > Apple". */
export async function categoryIndex() {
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

export async function activeCategory(categoryId: string) {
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
export async function categoryPaths(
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

export const productSelect = {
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

export type ProductRow = Prisma.ProductGetPayload<{
  select: typeof productSelect;
}>;

export async function activeProduct(productId: string): Promise<ProductRow> {
  const product = await dbClient.product.findFirst({
    where: { id: productId, ...whereActiveProduct },
    select: productSelect,
  });
  if (product == null) refused(PRODUCT_NOT_FOUND);
  return product;
}

export function productView(ctx: ToolContext, product: ProductRow) {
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
export const productSummary = (ctx: ToolContext, productId: string) =>
  afterWrite(async () =>
    productView(
      ctx,
      await dbClient.product.findUniqueOrThrow({
        where: { id: productId },
        select: productSelect,
      }),
    ),
  );

export const nameJson = localeTextJson(
  'The name in each language. English (en) is required: the page address is made from it. Give Russian (ru) and Turkmen (tk) too when you can.',
);

export async function createdCategoryResult(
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
