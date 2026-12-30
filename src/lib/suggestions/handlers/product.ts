import { categoryLabel } from '@/lib/categoryActivity';
import { CATEGORY_NOT_FOUND } from '@/lib/categoryWrites';
import dbClient from '@/lib/dbClient';
import {
  Locale,
  LOCALES,
  mergeLocaleText,
  parseLocaleText,
  storedLocaleText,
} from '@/lib/mcp/catalogKit';
import {
  hasPriceLinkConflict,
  ownedPriceIds,
  PRICE_TAKEN_MESSAGE,
} from '@/lib/productPriceLinks';
import {
  checkNewProduct,
  createProduct,
  editProduct,
  PRODUCT_NOT_FOUND,
  ProductEdit,
} from '@/lib/productWrites';
import { referencedPriceIds } from '@/lib/outOfStock';
import { slugify } from '@/pages/lib/utils';
import { displayPriceOf } from '@/pages/lib/priceDisplay';
import { basePriceIdOf } from '@/pages/lib/saleVariant';
import { parseVariantTag } from '@/pages/product/utils';
import type { Product, Suggestion } from '@prisma/client';

import { isPlaceholder } from '../placeholders';
import type {
  Json,
  ProposedChange,
  SuggestionDescription,
  SuggestionHandler,
  SuggestionTarget,
} from '../types';
import {
  APPROVAL,
  BrandCreateValue,
  categoryScopeKeys,
  creationValues,
  fieldLock,
  isBigChange,
  isNearZero,
  isStringList,
  PriceCreateValue,
  PRODUCT_CATEGORY,
  PRODUCT_CREATE,
  PRODUCT_DESCRIPTION,
  PRODUCT_EDIT,
  PRODUCT_IMAGES,
  PRODUCT_STOCK,
  ProductCreateValue,
  priceOwnerLock,
  priceStockLock,
  sameText,
  textOrNull,
  waitingThing,
} from './common';
import { categoryNamer } from './category';

type TextField = { key: 'name' | 'description'; locale: Locale };

/** "name.ru" and "description.tk"; null for any other field. */
function textField(field: string): TextField | null {
  const [key, locale] = field.split('.');
  return (key === 'name' || key === 'description') &&
    LOCALES.includes(locale as Locale)
    ? { key, locale: locale as Locale }
    : null;
}

const activeProduct = (id: string) =>
  dbClient.product.findFirst({ where: { id, deletedAt: null } });

/** The fields of a product the checks below read. */
type ProductState = Pick<Product, 'id' | 'price' | 'tags' | 'categoryId'>;

/**
 * The product, or the author's own new one as it is to be made: only its base
 * price and variants are ever changed before it exists.
 */
async function productState(
  id: string,
  alongside?: ProposedChange[],
): Promise<ProductState | null> {
  if (!isPlaceholder(id)) return activeProduct(id);
  const wanted = (await waitingThing(
    id,
    'product',
    alongside,
  )) as ProductCreateValue | null;
  return wanted && { ...wanted, id };
}

/** The base price's id; a legacy hand-typed amount is served as it is. */
const basePriceOf = (product: Product): string | null =>
  basePriceIdOf(product.price) ?? product.price ?? null;

const storedBasePrice = (value: Json): string | null =>
  value == null ? null : `[${String(value)}]`;

function liveValue(product: Product, field: string): Json {
  const text = textField(field);
  if (text) return parseLocaleText(product[text.key])[text.locale] ?? null;
  switch (field) {
    case 'brandId':
      return product.brandId;
    case 'categoryId':
      return product.categoryId;
    case 'price':
      return basePriceOf(product);
    case 'tags':
      return product.tags;
    case 'videoUrls':
      return product.videoUrls;
    case 'stock':
      return product.outOfStockAt != null;
    default:
      // Not suggestable: `validate` refuses it.
      return null;
  }
}

const FIELDS: Record<string, (field: string) => boolean> = {
  [PRODUCT_EDIT]: (field) =>
    textField(field)?.key === 'name' ||
    ['brandId', 'price', 'tags', 'videoUrls'].includes(field),
  [PRODUCT_DESCRIPTION]: (field) => textField(field)?.key === 'description',
  [PRODUCT_CATEGORY]: (field) => field === 'categoryId',
  [PRODUCT_STOCK]: (field) => field === 'stock',
};

/** The price ids the product would own with this one field changed. */
function ownedAfter(
  product: ProductState,
  field: string,
  value: Json,
): string[] {
  return ownedPriceIds(
    field === 'price' ? storedBasePrice(value) : product.price,
    field === 'tags' ? (value as string[]) : product.tags,
  );
}

/**
 * Those of the prices that the author's waiting price change already gives to
 * this product: it holds their lock, and must not be replaced for it.
 */
async function alreadyGiven(
  priceIds: string[],
  productId: string,
): Promise<Set<string>> {
  const rows = await dbClient.suggestion.findMany({
    where: {
      itemType: 'price',
      itemId: { in: priceIds },
      field: 'productId',
      status: 'WAITING',
    },
    select: { itemId: true, newValue: true },
  });
  return new Set(
    rows.filter((row) => row.newValue === productId).map((row) => row.itemId),
  );
}

async function keys(target: SuggestionTarget, value: Json) {
  const product = (await productState(target.itemId))!;
  const { field } = target;
  const lockKeys = [fieldLock(target)];
  const scopeKeys = [
    `product:${product.id}`,
    ...(await categoryScopeKeys([
      product.categoryId,
      field === 'categoryId' ? String(value) : null,
    ])),
  ];

  if (field === 'brandId') scopeKeys.push(`brand:${value}`);
  if (field === 'price' || field === 'tags') {
    const before = ownedPriceIds(product.price, product.tags);
    const after = ownedAfter(product, field, value);
    const moved = [
      ...before.filter((id) => !after.includes(id)),
      ...after.filter((id) => !before.includes(id)),
    ];
    const given = await alreadyGiven(moved, product.id);
    moved
      .filter((id) => !given.has(id))
      .forEach((id) => lockKeys.push(priceOwnerLock(id)));
    // Every price the field named or names: none may be deleted meanwhile.
    const referenced =
      field === 'price'
        ? referencedPriceIds(product.price, []).concat(
            value == null ? [] : [String(value)],
          )
        : referencedPriceIds(null, [...product.tags, ...(value as string[])]);
    referenced.forEach((id) => scopeKeys.push(`price:${id}`));
  }
  if (field === 'stock') {
    const prices = await dbClient.prices.findMany({
      where: { productId: product.id },
      select: { id: true },
    });
    prices.forEach(({ id }) => {
      lockKeys.push(priceStockLock(id));
      scopeKeys.push(`price:${id}`);
    });
  }
  return { lockKeys, scopeKeys };
}

/** The type of the wanted value; the reason it is refused, or null. */
function shapeError(field: string, value: Json): string | null {
  const text = textField(field);
  if (text) {
    if (value !== null && typeof value !== 'string') return 'emptyField';
    return text.key === 'name' &&
      text.locale === 'en' &&
      textOrNull(value) == null
      ? 'englishNameRequired'
      : null;
  }
  switch (field) {
    case 'brandId':
      return textOrNull(value) == null ? 'brandRequired' : null;
    case 'categoryId':
      return textOrNull(value) == null ? CATEGORY_NOT_FOUND : null;
    case 'price':
      return value === null || textOrNull(value) != null ? null : 'emptyField';
    case 'stock':
      return typeof value === 'boolean' ? null : 'emptyField';
    default:
      return isStringList(value) ? null : 'emptyField';
  }
}

async function validate(
  action: string,
  target: SuggestionTarget,
  value: Json,
  alongside?: ProposedChange[],
): Promise<string | null> {
  const { field } = target;
  if (target.itemType !== 'product' || !FIELDS[action](field)) {
    return 'Unknown field';
  }
  const invalid = shapeError(field, value);
  if (invalid != null) return invalid;
  const product =
    field === 'price' || field === 'tags'
      ? await productState(target.itemId, alongside)
      : await activeProduct(target.itemId);
  if (product == null) return PRODUCT_NOT_FOUND;

  if (field === 'price' || field === 'tags') {
    const wanted =
      field === 'price'
        ? [value].filter(isPlaceholder)
        : referencedPriceIds(null, value as string[]).filter(isPlaceholder);
    const owned = ownedAfter(product, field, value);
    // eslint-disable-next-line no-restricted-syntax
    for (const id of wanted) {
      // eslint-disable-next-line no-await-in-loop
      const price = (await waitingThing(
        id,
        'price',
        alongside,
      )) as PriceCreateValue | null;
      if (price == null) return 'Price not found';
      if (
        price.productId != null &&
        price.productId !== product.id &&
        owned.includes(id)
      ) {
        return PRICE_TAKEN_MESSAGE;
      }
    }
  }

  if (field === 'brandId') {
    const brand = isPlaceholder(value)
      ? await waitingThing(value, 'brand', alongside)
      : await dbClient.brand.findUnique({
          where: { id: String(value) },
          select: { id: true },
        });
    if (!brand) return 'brandNotFound';
  }
  if (field === 'categoryId') {
    const category = isPlaceholder(value)
      ? await waitingThing(value, 'category', alongside)
      : await dbClient.category.findFirst({
          where: { id: String(value), deletedAt: null },
          select: { id: true },
        });
    if (!category) return CATEGORY_NOT_FOUND;
  }
  if (field === 'price' && value !== null && !isPlaceholder(value)) {
    const price = await dbClient.prices.findUnique({
      where: { id: String(value) },
      select: { id: true },
    });
    if (!price) return 'Price not found';
  }
  if (
    (field === 'price' || field === 'tags') &&
    (await hasPriceLinkConflict(
      dbClient,
      product.id,
      ownedPriceIds(product.price, product.tags),
      ownedAfter(product, field, value),
    ))
  ) {
    return PRICE_TAKEN_MESSAGE;
  }
  return null;
}

/** The same save `editProduct` gets from the admin form and the MCP tools. */
function editFor(product: Product, field: string, value: Json): ProductEdit {
  const text = textField(field);
  if (text) {
    const current = parseLocaleText(product[text.key]);
    const merged = mergeLocaleText(current, {
      [text.locale]: textOrNull(value) == null ? '' : String(value),
    });
    if (text.key === 'name') return { name: storedLocaleText(merged) };
    return {
      description:
        Object.keys(merged).length > 0 ? storedLocaleText(merged) : null,
    };
  }
  switch (field) {
    case 'brandId':
      return { brandId: String(value) };
    case 'categoryId':
      return { categoryId: String(value) };
    case 'price':
      return { price: storedBasePrice(value) };
    case 'tags':
      return { tags: value as string[] };
    case 'videoUrls':
      return { videoUrls: value as string[] };
    default:
      return { isOutOfStock: value === true };
  }
}

/** "Name ($10, 200 TMT)"; a price still to be made has its manat only if typed. */
async function priceNames(ids: string[]) {
  const rows = await dbClient.prices.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, price: true, priceInTmt: true },
  });
  const waiting = await creationValues(ids.filter(isPlaceholder));
  const all = [
    ...rows,
    ...[...waiting].map(([id, value]) => ({
      id,
      ...(value as PriceCreateValue),
    })),
  ];
  return new Map(
    all.map((row) => [
      row.id,
      `${row.name} ($${row.price}${
        row.priceInTmt == null ? '' : `, ${row.priceInTmt} TMT`
      })`,
    ]),
  );
}

/**
 * Which price a changed variant had and gets. A variant is known by its text and
 * colour; one renamed in the same save is matched by its place.
 */
function variantSwaps(before: string[], after: string[]) {
  const old = before.map(parseVariantTag);
  const next = after.map(parseVariantTag);
  const keyOf = (tag: (typeof old)[number]) =>
    JSON.stringify([tag.specText, tag.colorId]);
  const kept = new Set(next.map(keyOf));
  return next.map((tag, index) => {
    const inPlace =
      old[index] && !kept.has(keyOf(old[index])) ? old[index] : undefined;
    const was = old.find((one) => keyOf(one) === keyOf(tag)) ?? inPlace;
    return [was?.priceId ?? null, tag.priceId ?? null] as const;
  });
}

/**
 * Picking another price for the product or a variant moves what the shop shows
 * just as editing a price does, so it is checked the same way.
 */
async function priceSwapWarnings(
  field: string,
  from: Json,
  to: Json,
): Promise<string[]> {
  let swaps: (readonly [string | null, string | null])[] = [];
  if (field === 'price') {
    swaps = [[from as string | null, to as string | null]];
  } else if (field === 'tags') {
    swaps = variantSwaps((from ?? []) as string[], to as string[]);
  }
  swaps = swaps.filter(([was, next]) => was !== next);
  if (swaps.length === 0) return [];

  const rows = await dbClient.prices.findMany({
    where: {
      id: { in: swaps.flat().filter((id): id is string => id != null) },
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  // A legacy hand-typed amount names no row: it is the price itself.
  const shown = (value: string | null) => {
    if (value == null) return null;
    const row = byId.get(value);
    if (row) return displayPriceOf(row);
    return Number.isFinite(Number(value)) ? value : null;
  };
  const found = new Set<string>();
  swaps.forEach(([was, next]) => {
    if (isBigChange(shown(was), shown(next))) found.add(APPROVAL.bigChange);
    if (isNearZero(shown(next))) found.add(APPROVAL.nearZero);
    // A variant without its own price still shows the product's.
    if (field === 'price' && next == null && shown(was) != null) {
      found.add(APPROVAL.noPrice);
    }
  });
  return [...found];
}

/** Turns a stored value into words: names instead of ids. */
async function formatter(
  field: string,
  values: Json[],
): Promise<(value: Json) => string> {
  const present = values.filter((value) => value != null);
  let format = (value: Json) => String(value);

  if (field === 'brandId') {
    const brands = await dbClient.brand.findMany({
      where: { id: { in: present.map(String) } },
      select: { id: true, name: true },
    });
    const names = new Map(brands.map((brand) => [brand.id, brand.name]));
    const waiting = await creationValues(
      present.map(String).filter(isPlaceholder),
    );
    waiting.forEach((wanted, id) =>
      names.set(id, (wanted as BrandCreateValue).name),
    );
    format = (value) => names.get(String(value)) ?? APPROVAL.gone;
  } else if (field === 'categoryId') {
    const path = await categoryNamer(present.map(String));
    format = (value) => path(String(value));
  } else if (field === 'price') {
    const names = await priceNames(present.map(String));
    // A legacy hand-typed amount names no row: shown as it is. Anything else
    // unnamed is the id of a deleted price.
    format = (value) =>
      names.get(String(value)) ??
      (Number.isFinite(Number(value)) ? String(value) : APPROVAL.gone);
  } else if (field === 'stock') {
    format = (value) => (value ? APPROVAL.outOfStock : APPROVAL.inStock);
  } else if (field === 'videoUrls') {
    format = (value) => (value as string[]).join('\n') || APPROVAL.none;
  } else if (field === 'tags') {
    const tags = (present as string[][]).flat().map(parseVariantTag);
    const [prices, colors] = await Promise.all([
      priceNames(tags.flatMap((tag) => tag.priceId ?? [])),
      dbClient.color.findMany({
        where: { id: { in: tags.flatMap((tag) => tag.colorId ?? []) } },
        select: { id: true, name: true },
      }),
    ]);
    const colorNames = new Map(colors.map((color) => [color.id, color.name]));
    format = (value) =>
      (value as string[])
        .map((tag) => {
          const { specText, colorId, priceId } = parseVariantTag(tag);
          return [
            specText,
            colorId && (colorNames.get(colorId) ?? APPROVAL.gone),
            priceId && (prices.get(priceId) ?? APPROVAL.gone),
          ]
            .filter(Boolean)
            .join(', ');
        })
        .join('; ') || APPROVAL.none;
  }
  return (value) =>
    value == null || value === '' ? APPROVAL.none : format(value);
}

const LABELS: Record<string, string> = {
  name: APPROVAL.name,
  description: APPROVAL.description,
  brandId: APPROVAL.brand,
  categoryId: APPROVAL.category,
  price: APPROVAL.basePrice,
  tags: APPROVAL.variants,
  videoUrls: APPROVAL.videos,
  stock: APPROVAL.stock,
};

async function describe(row: Suggestion): Promise<SuggestionDescription> {
  // A change of a new product that is not made yet goes by its wanted name.
  const product = isPlaceholder(row.itemId)
    ? await creationValues([row.itemId]).then((values) => {
        const wanted = values.get(row.itemId) as ProductCreateValue | undefined;
        return wanted && { name: wanted.name, imgUrls: [] as string[] };
      })
    : await dbClient.product.findUnique({
        where: { id: row.itemId },
        select: { name: true, imgUrls: true },
      });
  const text = textField(row.field);
  const format = await formatter(row.field, [row.oldValue, row.newValue]);
  // Only while waiting: later the prices no longer show what they did.
  const warnings =
    row.status === 'WAITING'
      ? await priceSwapWarnings(row.field, row.oldValue, row.newValue)
      : [];
  return {
    itemName: product ? categoryLabel(product.name) : APPROVAL.gone,
    pictureUrl: product?.imgUrls[0] ?? null,
    lines: [
      {
        label: LABELS[text?.key ?? row.field],
        ...(text ? { locale: text.locale } : {}),
        from: format(row.oldValue),
        to: format(row.newValue),
      },
    ],
    warnings,
  };
}

function productHandler(action: string): SuggestionHandler {
  return {
    action,
    async readLive(target) {
      const product = await activeProduct(target.itemId);
      return product ? liveValue(product, target.field) : undefined;
    },
    keys,
    validate: (target, value, _stage, alongside) =>
      validate(action, target, value, alongside),
    // Texts: outer spaces and "" against null are no change. Everything else:
    // strings, booleans and ordered lists of strings, so JSON text will do.
    equals: (a, b) =>
      typeof a === 'string' || typeof b === 'string'
        ? sameText(a, b)
        : JSON.stringify(a) === JSON.stringify(b),
    async needsConfirm(live, value, target) {
      const found = await priceSwapWarnings(target!.field, live, value);
      return found.length > 0;
    },
    async apply(target, value, context) {
      const product = await activeProduct(target.itemId);
      if (!product) return { ok: false, reason: PRODUCT_NOT_FOUND };
      const edit = editFor(product, target.field, value);
      const text = textField(target.field);
      const result = await editProduct(
        {
          userId: context.actor.id,
          activityMeta: context.activityMeta,
          approval: {
            // The log names a product by one language; say what changed in
            // the others too.
            ...(text?.key === 'name'
              ? {
                  nameChange: {
                    from: liveValue(product, target.field) as string | null,
                    to: textOrNull(value),
                  },
                }
              : {}),
          },
        },
        product.id,
        edit,
        context.revalidator,
      );
      return result.success
        ? { ok: true, resultId: product.id }
        : { ok: false, reason: result.message ?? 'Failed to save' };
    },
    describe,
  };
}

const isText = (value: unknown): value is string => typeof value === 'string';

/** A correction sends raw JSON, so every key is checked. */
const CREATE_SHAPE: Record<
  keyof ProductCreateValue,
  (value: unknown) => boolean
> = {
  name: isText,
  categoryId: isText,
  brandId: isText,
  description: (value) => value === null || isText(value),
  tags: isStringList,
  videoUrls: isStringList,
  price: (value) => value === null || isText(value),
  isOutOfStock: (value) => typeof value === 'boolean',
};

const hasCreateShape = (value: unknown): value is ProductCreateValue =>
  value != null &&
  typeof value === 'object' &&
  Object.keys(value).every((key) => key in CREATE_SHAPE) &&
  Object.entries(CREATE_SHAPE).every(([key, is]) =>
    is((value as Record<string, unknown>)[key]),
  );

const slugOf = (name: string): string =>
  slugify(parseLocaleText(name).en ?? '');

/**
 * The checks of `createProduct`, where the category, brand and prices may be
 * the author's own that still wait to be made.
 */
async function newProductError(
  productId: string,
  value: ProductCreateValue,
  alongside?: ProposedChange[],
): Promise<string | null> {
  // `createProduct` reads it as JSON.
  if (Object.keys(parseLocaleText(value.name)).length === 0) {
    return 'englishNameRequired';
  }
  const { categoryId, brandId, price, tags } = value;
  const waiting = {
    category:
      isPlaceholder(categoryId) &&
      (await waitingThing(categoryId, 'category', alongside)) != null,
    brand:
      isPlaceholder(brandId) &&
      (await waitingThing(brandId, 'brand', alongside)) != null,
  };
  const checked = await checkNewProduct(value, waiting);
  if (checked.ok === false) return checked.message;

  const owned = ownedPriceIds(price, tags);
  const referenced = referencedPriceIds(price, tags);
  const live = await dbClient.prices.findMany({
    where: { id: { in: referenced.filter((id) => !isPlaceholder(id)) } },
    select: { id: true },
  });
  const found = new Set(live.map(({ id }) => id));
  // eslint-disable-next-line no-restricted-syntax
  for (const id of referenced.filter((one) => !found.has(one))) {
    const wanted = isPlaceholder(id)
      ? // eslint-disable-next-line no-await-in-loop
        ((await waitingThing(
          id,
          'price',
          alongside,
        )) as PriceCreateValue | null)
      : null;
    if (wanted == null) return 'Price not found';
    // A waiting price may already be meant for another new product.
    if (
      wanted.productId != null &&
      wanted.productId !== productId &&
      owned.includes(id)
    ) {
      return PRICE_TAKEN_MESSAGE;
    }
  }
  return null;
}

/** It stays hidden unless its pictures wait to be added after it. */
async function hiddenWarnings(row: Suggestion): Promise<string[]> {
  if (row.status !== 'WAITING') return [];
  const pictures = await dbClient.suggestion.count({
    where: {
      action: PRODUCT_IMAGES,
      itemId: row.itemId,
      status: 'WAITING',
      expiresAt: { gt: new Date() },
    },
  });
  return pictures > 0 ? [] : [APPROVAL.noImage];
}

/** What a new product will be, in names and values. */
async function describeNewProduct(
  row: Suggestion,
): Promise<SuggestionDescription> {
  const value = row.newValue as ProductCreateValue;
  const line = async (
    label: string,
    field: string,
    wanted: Json,
  ): Promise<SuggestionDescription['lines']> => [
    { label, from: null, to: (await formatter(field, [wanted]))(wanted) },
  ];
  const texts = (label: string, raw: string | null) => {
    const text = parseLocaleText(raw);
    return LOCALES.flatMap((locale) =>
      text[locale]
        ? [{ label, locale, from: null, to: text[locale] as string }]
        : [],
    );
  };
  const basePrice = basePriceIdOf(value.price) ?? value.price;
  return {
    itemName: categoryLabel(value.name),
    pictureUrl: null,
    lines: [
      ...texts(APPROVAL.name, value.name),
      ...texts(APPROVAL.description, value.description),
      ...(await line(APPROVAL.category, 'categoryId', value.categoryId)),
      ...(await line(APPROVAL.brand, 'brandId', value.brandId)),
      ...(basePrice != null
        ? await line(APPROVAL.basePrice, 'price', basePrice)
        : []),
      ...(value.tags.length > 0
        ? await line(APPROVAL.variants, 'tags', value.tags)
        : []),
      ...(value.videoUrls.length > 0
        ? await line(APPROVAL.videos, 'videoUrls', value.videoUrls)
        : []),
      ...(value.isOutOfStock ? await line(APPROVAL.stock, 'stock', true) : []),
    ],
    warnings: await hiddenWarnings(row),
  };
}

const productCreate: SuggestionHandler = {
  action: PRODUCT_CREATE,

  // Never asked for a placeholder; nothing to compare with.
  async readLive() {
    return null;
  },

  async keys(target, newValue) {
    const { name, categoryId, brandId, price, tags } =
      newValue as ProductCreateValue;
    const nameKey = `product-slug:${slugOf(name)}`;
    // Refused, never replaced: the author's own change of another thing that
    // claims one of these prices stays.
    const priceKeys = ownedPriceIds(price, tags).map(priceOwnerLock);
    return {
      lockKeys: [fieldLock(target), nameKey, ...priceKeys],
      nameKeys: [nameKey, ...priceKeys],
      scopeKeys: [
        `product:${target.itemId}`,
        `brand:${brandId}`,
        ...referencedPriceIds(price, tags).map((id) => `price:${id}`),
        ...(await categoryScopeKeys([categoryId])),
      ],
    };
  },

  async validate(target, newValue, _stage, alongside) {
    if (target.itemType !== 'product') return 'Unknown field';
    return hasCreateShape(newValue)
      ? newProductError(target.itemId, newValue, alongside)
      : 'emptyField';
  },

  async apply(_target, newValue, context) {
    const result = await createProduct(
      {
        userId: context.actor.id,
        activityMeta: context.activityMeta,
        approval: {},
      },
      {
        ...(newValue as ProductCreateValue),
        description: (newValue as ProductCreateValue).description ?? undefined,
        imgUrls: [],
        isRecommended: false,
      },
      context.revalidator,
    );
    return result.success
      ? { ok: true, resultId: result.data!.id }
      : { ok: false, reason: result.message ?? 'Failed to save' };
  },

  describe: describeNewProduct,
};

export const productHandlers: SuggestionHandler[] = [
  productCreate,
  ...[PRODUCT_EDIT, PRODUCT_DESCRIPTION, PRODUCT_CATEGORY, PRODUCT_STOCK].map(
    productHandler,
  ),
];
