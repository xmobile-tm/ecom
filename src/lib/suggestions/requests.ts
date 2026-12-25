/**
 * Turns a Helper's request to a section 3 route into the changes to suggest.
 * The admin screens send whole forms, so only what differs from the live value
 * becomes a change. A request with anything not covered here is refused as a
 * whole: nothing is ever dropped silently. Nothing here writes.
 *
 * A follow-up on the author's own thing that still waits to be made goes into
 * its creation; see `foldedProduct` for the one case that cannot.
 *
 * To cover one more action: give it a handler, then return its change here.
 */
import { SUGGESTION_BLOCKED } from '@/lib/approvalCodes';
import { parseCategoryHierarchyBody } from '@/lib/categoryHierarchyBody';
import { CATEGORY_NOT_FOUND } from '@/lib/categoryWrites';
import dbClient from '@/lib/dbClient';
import { PRODUCT_NOT_DELETED, PRODUCT_NOT_FOUND } from '@/lib/productWrites';
import { referencedPriceIds } from '@/lib/outOfStock';
import { ownedPriceIds } from '@/lib/productPriceLinks';
import type { PriceSheetChange } from '@/lib/priceSheetPlan';
import { fileToken } from '@/lib/productImageOrder';
import { trimLocaleName, trimName } from '@/lib/trimName';
import {
  LOCALES,
  parseLocaleText,
  storedLocaleText,
} from '@/lib/mcp/catalogKit';
import { BRAND_NAME_REQUIRED, BRAND_NOT_FOUND } from '@/lib/brandWrites';
import { rateForPrice } from '@/lib/dollarRates';
import {
  derivedDisplayFrom,
  pricesFromUsd,
  storedPrice,
  tmtFromUsd,
} from '@/pages/lib/priceDisplay';
import { basePriceIdOf } from '@/pages/lib/saleVariant';
import type { Prices, Suggestion } from '@prisma/client';

import {
  BRAND_CREATE,
  BRAND_RENAME,
  BrandCreateValue,
  CATEGORY_CREATE,
  CATEGORY_DELETE,
  CategoryCreateValue,
  CATEGORY_IMAGES,
  CATEGORY_MOVE,
  CATEGORY_POPULAR,
  CATEGORY_RENAME,
  CATEGORY_REORDER,
  PRICE_CREATE,
  PRICE_DELETE,
  PRICE_EDIT,
  PriceCreateValue,
  PRODUCT_CATEGORY,
  PRODUCT_CREATE,
  PRODUCT_DELETE,
  PRODUCT_DESCRIPTION,
  PRODUCT_EDIT,
  PRODUCT_IMAGES,
  PRODUCT_RESTORE,
  PRODUCT_STOCK,
  ProductCreateValue,
  sameText,
  textOrNull,
} from './handlers/common';
import {
  arrangePictures,
  FormUpload,
  keepUploads,
  readFormPictures,
} from './formPictures';
import { categoryOrderStep } from './handlers/category';
import { isPastedUrl } from './handlers/images';
import { newPriceBody } from './handlers/price';
import { refreshSuggestions } from './engine';
import { waitingDependents } from './lifecycle';
import { CREATE_FIELD, isPlaceholder, newPlaceholderId } from './placeholders';
import type { ProposedChange } from './types';

export type HelperRequest =
  /**
   * `withdraw`: a waiting suggestion to take back when nothing is left to
   * change (reorder steps that add up to the live order again).
   */
  /**
   * `supersedes`: waiting suggestions these changes make pointless.
   * `discard`: removes what was saved for them, if they end up not stored.
   */
  | {
      changes: ProposedChange[];
      withdraw?: string;
      supersedes?: string[];
      discard?: () => Promise<unknown>;
    }
  /** The author takes back their own waiting suggestion, nothing else. */
  | { withdrawOnly: string }
  /** Not covered: the plain "needs approval" refusal. */
  | { needsApproval: true }
  | { status: number; message: string; code?: string };

type ProductChanges = {
  changes: ProposedChange[];
  supersedes?: string[];
};

const NOT_COVERED: HelperRequest = { needsApproval: true };
const BAD_REQUEST: HelperRequest = { status: 400, message: 'Invalid request' };

/** Text fields of a multipart form, and whether it carried any file. */
export type HelperForm = {
  fields: Record<string, string[]>;
  hasFiles: boolean;
  /** The files, only for a request that can take pictures. */
  uploads?: FormUpload[];
};

const only = (object: object, allowed: string[]) =>
  Object.keys(object).every((key) => allowed.includes(key));

const sameList = (a: string[], b: string[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Text areas hand back "\n", whatever line ends were stored. */
const lines = (value: string | null | undefined): string | null =>
  value == null ? null : value.replace(/\r\n?/g, '\n');

/** One change per language whose text differs. */
function localeChanges(
  target: { action: string; itemType: string; itemId: string },
  key: 'name' | 'description',
  stored: string | null,
  sent: string | null,
): ProposedChange[] {
  const before = parseLocaleText(stored);
  const after = parseLocaleText(sent);
  return LOCALES.filter(
    (locale) => !sameText(lines(before[locale]), lines(after[locale])),
  ).map((locale) => ({
    ...target,
    field: `${key}.${locale}`,
    newValue: textOrNull(after[locale]),
  }));
}

const stringList = (json: string): string[] | null => {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) && value.every((v) => typeof v === 'string')
      ? value
      : null;
  } catch {
    return null;
  }
};

const PRODUCT_FIELDS = [
  'name',
  'categoryId',
  'brandId',
  'description',
  'price',
  'tags',
  'videoUrls',
  'isOutOfStock',
  'isRecommended',
  'imageUrls',
  'deleteImageUrls',
  'imageOrder',
];

/**
 * The author's own waiting pictures of a thing, which a form builds on. `shown`
 * is the one the screen showed; a refusal when that is no longer it.
 */
async function waitingPictures(
  target: { action: string; itemType: string; itemId: string },
  authorId: string,
  shown: string | undefined,
): Promise<{ waiting: Suggestion | null } | HelperRequest> {
  // One whose live pictures have moved on is outdated, not a base to build on.
  await refreshSuggestions({ ...target, authorId });
  const waiting = await dbClient.suggestion.findFirst({
    where: { ...target, authorId, status: 'WAITING' },
  });
  if (shown && waiting?.id !== shown) {
    return {
      status: 409,
      code: SUGGESTION_BLOCKED,
      message: 'The waiting pictures changed. Reload and try again.',
    };
  }
  return { waiting };
}

/**
 * What a product form does with the pictures, as one `product.images` change
 * holding the whole wanted list. It builds on the author's own waiting list, if
 * any. A screen showing the live pictures posts them on every save, so a form
 * that would not change the live list leaves a waiting one alone; one that
 * showed the waiting list says so with `imagesBase`.
 */
async function productPictures(
  product: { id: string; imgUrls: string[] },
  { fields, hasFiles, uploads = [] }: HelperForm,
  authorId: string,
): Promise<HelperRequest> {
  // A file nobody can read is never dropped silently.
  if (hasFiles && uploads.length === 0) return NOT_COVERED;
  const pictures = readFormPictures(fields, uploads);
  if (pictures === 'uncovered') return NOT_COVERED;
  if (pictures === 'invalid') return BAD_REQUEST;

  // Each picture once, as the arranged lists have them.
  const live = [...new Set(product.imgUrls)];
  const shown = fields.imagesBase?.[0];
  if (
    !shown &&
    uploads.length === 0 &&
    sameList(arrangePictures(live, pictures), live)
  ) {
    return { changes: [] };
  }

  const target = {
    action: PRODUCT_IMAGES,
    itemType: 'product',
    itemId: product.id,
  };
  const found = await waitingPictures(target, authorId, shown);
  if (!('waiting' in found)) return found;
  const { waiting } = found;
  const base = waiting ? (waiting.newValue as string[]) : live;
  // Only links may be new: never a local path or someone else's upload.
  if (
    pictures.pasted.some(
      (url) => !live.includes(url) && !base.includes(url) && !isPastedUrl(url),
    )
  ) {
    return { status: 400, message: 'Picture not found' };
  }

  const { refs, discard } = await keepUploads(authorId, pictures);
  // A live screen posting the default order reordered nothing: applying it
  // would undo the order that is waiting.
  const tokens = pictures.uploads.map(({ token }) => token);
  const reordered =
    shown != null ||
    !sameList(
      arrangePictures(live, pictures, tokens),
      arrangePictures(live, { ...pictures, order: null }, tokens),
    );
  const next = arrangePictures(
    base,
    reordered ? pictures : { ...pictures, order: null },
    refs,
  );
  if (sameList(next, live)) {
    return { changes: [], supersedes: waiting ? [waiting.id] : [] };
  }
  if (waiting && sameList(next, base)) return { changes: [] };
  return {
    changes: [{ ...target, field: 'images', newValue: next }],
    discard,
  };
}

/** A product form's changes and its pictures'. Last: see `productPictures`. */
async function withProductPictures(
  product: { id: string; imgUrls: string[] },
  { changes, supersedes = [] }: ProductChanges,
  form: HelperForm,
  authorId: string,
): Promise<HelperRequest> {
  const pictures = await productPictures(product, form, authorId);
  if (!('changes' in pictures)) return pictures;
  return {
    ...pictures,
    changes: [...changes, ...pictures.changes],
    supersedes: [...supersedes, ...(pictures.supersedes ?? [])],
  };
}

/** A locale map as it is stored, so equal names compare equal. */
const storedName = (name: string): string =>
  storedLocaleText(parseLocaleText(trimLocaleName(name)));

/**
 * `POST /api/product`: a new product. Its pictures are a change of their own,
 * approved after the product.
 */
export async function productCreateRequest(
  form: HelperForm,
  authorId: string,
): Promise<HelperRequest> {
  const { fields } = form;
  if (!only(fields, PRODUCT_FIELDS)) return NOT_COVERED;
  const value = (key: string): string | undefined => fields[key]?.[0];
  const list = (key: string) => stringList(value(key) || '[]');

  const dropped = list('deleteImageUrls');
  const tags = list('tags');
  const videoUrls = list('videoUrls');
  if (!dropped || !tags || !videoUrls) return BAD_REQUEST;
  // A new product has nothing to drop.
  if (dropped.length > 0) return NOT_COVERED;
  // The recommended list is blocked for Helpers.
  if (value('isRecommended') === 'true') return NOT_COVERED;

  const description = parseLocaleText(value('description'));
  const newValue: ProductCreateValue = {
    name: storedName(value('name') ?? '{}'),
    categoryId: value('categoryId') ?? '',
    brandId: value('brandId') ?? '',
    description:
      Object.keys(description).length > 0
        ? storedLocaleText(description)
        : null,
    tags,
    videoUrls: videoUrls.filter(Boolean),
    price: storedPrice(value('price') || null),
    isOutOfStock: value('isOutOfStock') === 'true',
  };
  const id = newPlaceholderId();
  const create: ProposedChange = {
    action: PRODUCT_CREATE,
    itemType: 'product',
    itemId: id,
    field: CREATE_FIELD,
    newValue,
  };
  return withProductPictures(
    { id, imgUrls: [] },
    { changes: [create] },
    form,
    authorId,
  );
}

/** The author's own, still waiting: changes fold into its creation. */
type WaitingThing = {
  placeholder: string;
  wanted: unknown;
  /** The suggestion that creates it. */
  rowId: Suggestion['id'];
};

type Thing =
  /** A live one, which may have started as a placeholder. */
  { id: string } | WaitingThing | { gone: true };

async function thingOf(
  id: string,
  itemType: 'category' | 'brand' | 'product' | 'price',
  authorId: string,
): Promise<Thing> {
  if (!isPlaceholder(id)) return { id };
  const where = { itemType, itemId: id, field: CREATE_FIELD };
  const made = await dbClient.suggestion.findFirst({
    where: { ...where, status: 'APPROVED', resultId: { not: null } },
  });
  if (made) return { id: made.resultId! };
  // One being approved right now is left to the engine to refuse.
  const waiting = await dbClient.suggestion.findFirst({
    where: {
      ...where,
      authorId,
      status: { in: ['WAITING', 'APPLYING'] },
      expiresAt: { gt: new Date() },
    },
  });
  return waiting
    ? { placeholder: id, wanted: waiting.newValue, rowId: waiting.id }
    : { gone: true };
}

const basePriceId = (stored: string | null) => basePriceIdOf(stored) ?? stored;

/**
 * A follow-up on the author's own new product goes into its creation. A base
 * price or variants naming a price that itself waits for this product cannot:
 * each would need the other first. Those become a change of the new product,
 * approved after both.
 */
async function foldedProduct(
  thing: WaitingThing,
  form: HelperForm,
  authorId: string,
): Promise<HelperRequest> {
  const { fields } = form;
  const value = (key: string): string | undefined => fields[key]?.[0];
  if (value('isRecommended') === 'true') return NOT_COVERED;

  const before = thing.wanted as ProductCreateValue;
  const next = { ...before };
  const name = value('name');
  if (name != null) next.name = storedName(name);
  // As the direct edit: an empty category or brand means "leave it".
  if (value('categoryId')) next.categoryId = value('categoryId')!;
  if (value('brandId')) next.brandId = value('brandId')!;
  if (value('description') != null) {
    const text = parseLocaleText(value('description'));
    const same = LOCALES.every((locale) =>
      sameText(
        lines(parseLocaleText(before.description)[locale]),
        lines(text[locale]),
      ),
    );
    if (!same) {
      next.description =
        Object.keys(text).length > 0 ? storedLocaleText(text) : null;
    }
  }
  if (value('videoUrls') != null) {
    const urls = stringList(value('videoUrls')!)?.filter(Boolean);
    if (urls == null) return BAD_REQUEST;
    next.videoUrls = urls;
  }
  if (value('isOutOfStock') != null) {
    next.isOutOfStock = value('isOutOfStock') === 'true';
  }

  // Prices and price moves that wait for this product to exist.
  const below = await waitingDependents(thing.rowId);
  const dependent = new Set(
    below
      .filter(
        (row) =>
          row.itemType === 'price' &&
          (row.field === CREATE_FIELD || row.field === 'productId'),
      )
      .map((row) => row.itemId),
  );
  const changes: ProposedChange[] = [];
  const supersedes: string[] = [];
  /** Where one of the two price fields goes. */
  const place = (
    field: 'price' | 'tags',
    wanted: string | string[] | null,
    created: string | string[] | null,
    references: string[],
    fold: () => void,
  ) => {
    const stored = below.find(
      (row) =>
        row.itemId === thing.placeholder &&
        row.action === PRODUCT_EDIT &&
        row.field === field,
    );
    const now = stored ? stored.newValue : created;
    if (JSON.stringify(wanted) === JSON.stringify(now)) return;
    if (references.some((id) => dependent.has(id))) {
      changes.push({
        action: PRODUCT_EDIT,
        itemType: 'product',
        itemId: thing.placeholder,
        field,
        newValue: wanted,
      });
      return;
    }
    fold();
    if (stored) supersedes.push(stored.id);
  };
  if (value('price') != null) {
    const stored = storedPrice(value('price') || null);
    const id = basePriceId(stored);
    place(
      'price',
      id,
      basePriceId(before.price),
      id == null ? [] : [id],
      () => {
        next.price = stored;
      },
    );
  }
  if (value('tags') != null) {
    const tags = stringList(value('tags')!);
    if (tags == null) return BAD_REQUEST;
    place('tags', tags, before.tags, referencedPriceIds(null, tags), () => {
      next.tags = tags;
    });
  }

  const same = (Object.keys(next) as (keyof ProductCreateValue)[]).every(
    (key) => JSON.stringify(next[key]) === JSON.stringify(before[key]),
  );
  if (!same) {
    // First, so the changes below depend on the new creation.
    changes.unshift({
      action: PRODUCT_CREATE,
      itemType: 'product',
      itemId: thing.placeholder,
      field: CREATE_FIELD,
      newValue: next,
    });
  }
  // It has no live pictures: only its own waiting ones.
  return withProductPictures(
    { id: thing.placeholder, imgUrls: [] },
    { changes, supersedes },
    form,
    authorId,
  );
}

/** `PUT /api/product` */
export async function productEditRequest(
  productId: string,
  form: HelperForm,
  authorId: string,
): Promise<HelperRequest> {
  const { fields } = form;
  // `imagesBase`: the waiting pictures the edit screen showed.
  if (!only(fields, [...PRODUCT_FIELDS, 'imagesBase'])) return NOT_COVERED;
  const thing = await thingOf(productId, 'product', authorId);
  if ('placeholder' in thing) return foldedProduct(thing, form, authorId);
  const product =
    'id' in thing
      ? await dbClient.product.findFirst({
          where: { id: thing.id, deletedAt: null },
        })
      : null;
  if (product == null) return { status: 404, message: PRODUCT_NOT_FOUND };

  const value = (key: string): string | undefined => fields[key]?.[0];
  const recommended = value('isRecommended');
  if (
    recommended != null &&
    (recommended === 'true') !== (product.recommendedOrder != null)
  ) {
    return NOT_COVERED;
  }

  const changes: ProposedChange[] = [];
  const change = (action: string, field: string, newValue: unknown) =>
    changes.push({
      action,
      itemType: 'product',
      itemId: product.id,
      field,
      newValue,
    });

  // As the direct edit: an empty category or brand means "leave it".
  const categoryId = value('categoryId');
  if (categoryId && categoryId !== product.categoryId) {
    change(PRODUCT_CATEGORY, 'categoryId', categoryId);
  }
  const target = { itemType: 'product', itemId: product.id };
  const name = value('name');
  if (name != null) {
    changes.push(
      ...localeChanges(
        { ...target, action: PRODUCT_EDIT },
        'name',
        product.name,
        name,
      ),
    );
  }
  const description = value('description');
  if (description != null) {
    changes.push(
      ...localeChanges(
        { ...target, action: PRODUCT_DESCRIPTION },
        'description',
        product.description,
        description,
      ),
    );
  }
  const brandId = value('brandId');
  if (brandId && brandId !== product.brandId) {
    change(PRODUCT_EDIT, 'brandId', brandId);
  }
  const price = value('price');
  if (price != null) {
    const next = basePriceId(storedPrice(price));
    if (next !== basePriceId(product.price)) {
      change(PRODUCT_EDIT, 'price', next);
    }
  }
  const tags = value('tags');
  if (tags != null) {
    const next = stringList(tags);
    if (next == null) return BAD_REQUEST;
    if (!sameList(next, product.tags)) change(PRODUCT_EDIT, 'tags', next);
  }
  const videoUrls = value('videoUrls');
  if (videoUrls != null) {
    const next = stringList(videoUrls)?.filter(Boolean);
    if (next == null) return BAD_REQUEST;
    // The form posts its empty boxes too.
    if (!sameList(next, product.videoUrls.filter(Boolean))) {
      change(PRODUCT_EDIT, 'videoUrls', next);
    }
  }
  const stock = value('isOutOfStock');
  if (stock != null && (stock === 'true') !== (product.outOfStockAt != null)) {
    change(PRODUCT_STOCK, 'stock', stock === 'true');
  }
  return withProductPictures(product, { changes }, form, authorId);
}

/**
 * `POST /api/product/move`: one line per product, as an edit of its category
 * alone. All of them share a group, so wrong ones can be left out at approval.
 */
export async function productMoveRequest(
  productIds: string[],
  categoryId: string,
  authorId: string,
): Promise<HelperRequest> {
  const form = { fields: { categoryId: [categoryId] }, hasFiles: false };
  const changes: ProposedChange[] = [];
  // eslint-disable-next-line no-restricted-syntax
  for (const productId of new Set(productIds)) {
    // eslint-disable-next-line no-await-in-loop
    const request = await productEditRequest(productId, form, authorId);
    if (!('changes' in request)) return request;
    changes.push(...request.changes);
  }
  return { changes };
}

/**
 * `POST /api/prices/bulk`: the changed rows of an uploaded price sheet. Manat
 * that only follows from the dollars is worked out at approval.
 */
export function priceSheetRequest(
  changes: PriceSheetChange[],
  current: Map<string, { displayPriceTmt: string | null }>,
): HelperRequest {
  return {
    changes: changes.map(({ id, data, to, pinned }) => {
      let amount: typeof data = data;
      if (pinned) {
        // Also one that stays as it is: new dollars must not move it.
        const display =
          data.displayPriceTmt ?? current.get(id)?.displayPriceTmt;
        amount = {
          ...data,
          priceInTmt: to.tmt,
          ...(display != null && { displayPriceTmt: display }),
        };
      } else if (data.price != null) {
        amount = { price: data.price };
      }
      return {
        action: PRICE_EDIT,
        itemType: 'price',
        itemId: id,
        field: 'amount',
        newValue: amount,
      };
    }),
  };
}

const PRICE_KEYS = [
  'id',
  'name',
  'price',
  'priceInTmt',
  'displayPriceTmt',
  'salePriceTmt',
  'isOutOfStock',
  'productId',
  // View only for a Helper: accepted only when they change nothing.
  'categoryId',
  'dollarRateId',
  'markChecked',
];

type PricePair = Partial<Record<(typeof PRICE_KEYS)[number], unknown>>;

const sameNumber = (a: unknown, b: unknown): boolean =>
  sameText(a, b) ||
  (textOrNull(a) != null && textOrNull(b) != null && Number(a) === Number(b));

/**
 * The money figures the Helper typed. The update-prices screen also sends what
 * it worked out from them at the row's rate; those are left to approval.
 */
async function typedAmount(row: Prices, pair: PricePair) {
  const sent: Record<string, string | null> = {};
  // As the direct save: a missing or null dollar or manat figure is no change.
  if (pair.price != null) sent.price = String(pair.price);
  if (pair.priceInTmt != null) sent.priceInTmt = String(pair.priceInTmt);
  if ('displayPriceTmt' in pair) {
    sent.displayPriceTmt =
      pair.displayPriceTmt == null ? null : String(pair.displayPriceTmt);
  }
  // A new dollar figure with the manat one it gives: only the dollars were
  // typed. Otherwise every figure sent is kept, as an admin's save would be.
  if (
    sent.price != null &&
    sent.priceInTmt != null &&
    !sameNumber(sent.price, row.price)
  ) {
    const rates = await dbClient.dollarRate.findMany({
      where: { currency: 'TMT' },
    });
    const rate = rateForPrice(row, rates)?.rate;
    const fromUsd = rate ? pricesFromUsd(Number(sent.price), rate) : null;
    if (fromUsd && sameNumber(sent.priceInTmt, fromUsd.priceInTmt)) {
      delete sent.priceInTmt;
      if (sameNumber(sent.displayPriceTmt, fromUsd.displayPriceTmt)) {
        delete sent.displayPriceTmt;
      }
    }
  }
  return Object.fromEntries(
    Object.entries(sent).filter(
      ([key, figure]) => !sameNumber(figure, row[key as keyof Prices]),
    ),
  );
}

/**
 * The manat the Helper typed for a new price, null for what only follows from
 * the dollars at the chosen rate: that is worked out again at approval.
 */
async function typedNewManat(
  usd: number,
  dollarRateId: number | null,
  priceInTmt: string,
  displayPriceTmt: string | null,
) {
  const rates = await dbClient.dollarRate.findMany({
    where: { currency: 'TMT' },
  });
  const rate = rateForPrice({ dollarRateId }, rates)?.rate;
  // The dialog keeps two decimals; a recompute rounds up to whole manat.
  const fromRate =
    rate != null &&
    [(usd * rate).toFixed(2), tmtFromUsd(usd, rate)].some((figure) =>
      sameNumber(priceInTmt, figure),
    );
  const derived =
    displayPriceTmt == null ||
    sameNumber(displayPriceTmt, derivedDisplayFrom(priceInTmt));
  return {
    priceInTmt: fromRate && derived ? null : priceInTmt,
    displayPriceTmt: derived ? null : displayPriceTmt,
  };
}

/**
 * What the author's waiting new product does with a price: "owns" it (approving
 * the product connects the two), only "uses" it, or neither.
 */
async function claimOn(
  productId: unknown,
  priceId: string,
  authorId: string,
): Promise<'owns' | 'uses' | null> {
  if (!isPlaceholder(productId)) return null;
  const thing = await thingOf(productId, 'product', authorId);
  if (!('placeholder' in thing)) return null;
  const { price, tags } = thing.wanted as ProductCreateValue;
  if (ownedPriceIds(price, tags).includes(priceId)) return 'owns';
  return referencedPriceIds(price, tags).includes(priceId) ? 'uses' : null;
}

/** The changes of one row of `pricePairs`; null when it is not covered. */
async function pairChanges(
  row: Prices,
  pair: PricePair,
  authorId: string,
): Promise<ProposedChange[] | null> {
  if (pair.markChecked) return null;
  if ('categoryId' in pair && (pair.categoryId ?? null) !== row.categoryId) {
    return null;
  }
  if (
    'dollarRateId' in pair &&
    (pair.dollarRateId ?? null) !== row.dollarRateId
  ) {
    return null;
  }

  const changes: ProposedChange[] = [];
  const change = (field: string, newValue: unknown) =>
    changes.push({
      action: PRICE_EDIT,
      itemType: 'price',
      itemId: row.id,
      field,
      newValue,
    });
  if (
    typeof pair.name === 'string' &&
    trimName(pair.name) !== trimName(row.name)
  ) {
    change('name', trimName(pair.name));
  }
  const amount = await typedAmount(row, pair);
  if (Object.keys(amount).length > 0) change('amount', amount);
  if ('salePriceTmt' in pair) {
    const sale = String(pair.salePriceTmt ?? '').trim() || null;
    if (!sameNumber(sale, row.salePriceTmt)) change('salePriceTmt', sale);
  }
  if ('isOutOfStock' in pair) {
    const out = pair.isOutOfStock === true;
    if (out !== (row.outOfStockAt != null)) change('isOutOfStock', out);
  }
  if ('productId' in pair) {
    const productId = (pair.productId ?? null) as string | null;
    if (
      productId !== row.productId &&
      (await claimOn(productId, row.id, authorId)) !== 'owns'
    ) {
      change('productId', productId);
    }
  }
  return changes;
}

/** One row of `pricePairs` for the author's own new price. */
async function foldedPrice(
  thing: WaitingThing,
  pair: PricePair,
  authorId: string,
): Promise<ProposedChange[] | HelperRequest> {
  if (pair.markChecked) return NOT_COVERED;
  const before = thing.wanted as PriceCreateValue;
  const next = { ...before };
  if ('isOutOfStock' in pair) {
    const out = pair.isOutOfStock === true;
    if (out !== (before.isOutOfStock === true)) next.isOutOfStock = out;
  }
  if (typeof pair.name === 'string') next.name = trimName(pair.name);
  if ('salePriceTmt' in pair) {
    const sale = String(pair.salePriceTmt ?? '').trim() || null;
    if (!sameNumber(sale, before.salePriceTmt)) next.salePriceTmt = sale;
  }
  if ('categoryId' in pair) {
    next.categoryId = (pair.categoryId || null) as string | null;
  }
  if ('dollarRateId' in pair) {
    const rate = (pair.dollarRateId ?? null) as number | null;
    if (rate != null && !Number.isInteger(rate)) return BAD_REQUEST;
    next.dollarRateId = rate;
  }
  if ('productId' in pair) {
    const productId = (pair.productId || null) as string | null;
    if (productId !== before.productId) {
      const claim = await claimOn(productId, thing.placeholder, authorId);
      if (claim === 'uses') {
        return {
          status: 400,
          message:
            'That new product already uses this price; connect them after approval',
        };
      }
      // Owned: approving the product connects them anyway.
      if (claim == null) next.productId = productId;
    }
  }

  // The figures as the screen shows them today.
  const tmt = (await newPriceBody(before))?.priceInTmt ?? null;
  const shown = {
    priceInTmt: tmt,
    displayPriceTmt:
      before.displayPriceTmt ?? (tmt == null ? null : derivedDisplayFrom(tmt)),
  };
  const rateMoved = next.dollarRateId !== before.dollarRateId;
  const moved =
    rateMoved ||
    (pair.price != null && !sameNumber(pair.price, before.price)) ||
    (pair.priceInTmt != null &&
      !sameNumber(pair.priceInTmt, shown.priceInTmt)) ||
    ('displayPriceTmt' in pair &&
      !sameNumber(pair.displayPriceTmt, shown.displayPriceTmt));
  if (moved) {
    if (pair.price != null) next.price = String(pair.price);
    // As the direct save: a new rate reprices what was not typed with it.
    let priceInTmt = rateMoved ? null : before.priceInTmt;
    if (pair.priceInTmt != null) priceInTmt = String(pair.priceInTmt);
    let display = rateMoved ? null : before.displayPriceTmt;
    if ('displayPriceTmt' in pair) {
      display =
        pair.displayPriceTmt == null ? null : String(pair.displayPriceTmt);
    }
    Object.assign(
      next,
      priceInTmt == null
        ? { priceInTmt, displayPriceTmt: display }
        : await typedNewManat(
            Number(next.price),
            next.dollarRateId,
            priceInTmt,
            display,
          ),
    );
  }

  const same = (Object.keys(next) as (keyof PriceCreateValue)[]).every(
    (key) => next[key] === before[key],
  );
  return same
    ? []
    : [
        {
          action: PRICE_CREATE,
          itemType: 'price',
          itemId: thing.placeholder,
          field: CREATE_FIELD,
          newValue: next,
        },
      ];
}

/** `PUT /api/prices`: every row of the multi-price save, or none. */
export async function priceEditRequest(
  body: unknown,
  authorId: string,
): Promise<HelperRequest> {
  const { pricePairs } = (body ?? {}) as { pricePairs?: unknown };
  if (!Array.isArray(pricePairs) || pricePairs.length === 0) {
    return { status: 400, message: 'No data provided' };
  }
  if (!only(body as object, ['pricePairs'])) return NOT_COVERED;
  const pairs = pricePairs as PricePair[];
  if (pairs.some((pair) => typeof pair?.id !== 'string')) return BAD_REQUEST;
  if (new Set(pairs.map((pair) => pair.id)).size !== pairs.length) {
    return BAD_REQUEST;
  }
  if (pairs.some((pair) => !only(pair, PRICE_KEYS))) return NOT_COVERED;

  // A new price goes by its real id once it has been approved.
  const things = await Promise.all(
    pairs.map((pair) => thingOf(pair.id as string, 'price', authorId)),
  );
  const rows = await dbClient.prices.findMany({
    where: {
      id: { in: things.flatMap((thing) => ('id' in thing ? [thing.id] : [])) },
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const changes: ProposedChange[] = [];
  // eslint-disable-next-line no-restricted-syntax
  for (const [index, pair] of pairs.entries()) {
    const thing = things[index];
    if ('placeholder' in thing) {
      // eslint-disable-next-line no-await-in-loop
      const folded = await foldedPrice(thing, pair, authorId);
      if (!Array.isArray(folded)) return folded;
      changes.push(...folded);
    } else {
      const row = 'id' in thing ? byId.get(thing.id) : undefined;
      if (row == null) return { status: 404, message: 'Price not found' };
      // eslint-disable-next-line no-await-in-loop
      const own = await pairChanges(row, pair, authorId);
      if (own == null) return NOT_COVERED;
      changes.push(...own);
    }
  }
  return { changes };
}

const NEW_PRICE_KEYS = [
  'name',
  'price',
  'priceInTmt',
  'displayPriceTmt',
  'salePriceTmt',
  'categoryId',
  'productId',
  'dollarRateId',
];

/** `POST /api/prices`: what `createPrice` takes, and nothing else. */
export async function priceCreateRequest(
  body: unknown,
): Promise<HelperRequest> {
  if (body == null || typeof body !== 'object') {
    return { status: 400, message: 'No data provided' };
  }
  if (!only(body, NEW_PRICE_KEYS)) return NOT_COVERED;
  const sent = body as Partial<Record<string, unknown>>;
  const { name, price, priceInTmt } = sent;
  if (name == null || price == null || priceInTmt == null) {
    return { status: 400, message: 'Missing required fields' };
  }
  if (typeof name !== 'string') return BAD_REQUEST;
  const dollarRateId = (sent.dollarRateId ?? null) as number | null;
  if (dollarRateId != null && !Number.isInteger(dollarRateId)) {
    return BAD_REQUEST;
  }
  const value: PriceCreateValue = {
    name: trimName(name),
    price: String(price),
    ...(await typedNewManat(
      Number(price),
      dollarRateId,
      String(priceInTmt),
      sent.displayPriceTmt == null ? null : String(sent.displayPriceTmt),
    )),
    salePriceTmt: String(sent.salePriceTmt ?? '').trim() || null,
    categoryId: (sent.categoryId || null) as string | null,
    productId: (sent.productId || null) as string | null,
    dollarRateId,
  };
  return {
    changes: [
      {
        action: PRICE_CREATE,
        itemType: 'price',
        itemId: newPlaceholderId(),
        field: CREATE_FIELD,
        newValue: value,
      },
    ],
  };
}

/** `DELETE /api/prices?id=` */
export async function priceDeleteRequest(
  id: unknown,
  authorId: string,
): Promise<HelperRequest> {
  const thing =
    typeof id === 'string' ? await thingOf(id, 'price', authorId) : null;
  if (thing && 'placeholder' in thing) {
    // Nothing was made yet: the suggestion is taken back. Not while others
    // use it, since those would go with it.
    return (await waitingDependents(thing.rowId)).length > 0
      ? {
          status: 409,
          message:
            'Other waiting changes use this new price. Withdraw them first.',
        }
      : { withdrawOnly: thing.rowId };
  }
  const row =
    thing && 'id' in thing
      ? await dbClient.prices.findUnique({
          where: { id: thing.id },
          select: { id: true },
        })
      : null;
  if (row == null) return { status: 404, message: 'Price not found' };
  return {
    changes: [
      {
        action: PRICE_DELETE,
        itemType: 'price',
        itemId: row.id,
        field: 'delete',
        newValue: true,
      },
    ],
  };
}

const CATEGORY_FIELDS = ['name', 'popular', 'predecessorId', 'imageUrl'];

const popularFlag = (fields: HelperForm['fields']): boolean | undefined => {
  const flag = fields.popular?.[0]?.toLowerCase();
  return flag == null ? undefined : ['true', '1', 'on', 'yes'].includes(flag);
};

const createChange = (
  itemType: 'category' | 'brand',
  itemId: string,
  newValue: CategoryCreateValue | BrandCreateValue,
): ProposedChange => ({
  action: itemType === 'category' ? CATEGORY_CREATE : BRAND_CREATE,
  itemType,
  itemId,
  field: CREATE_FIELD,
  newValue,
});

/** The waiting category as it should now be; no change when it already is. */
function foldedCategory(
  id: string,
  before: CategoryCreateValue,
  edit: Partial<CategoryCreateValue>,
): { changes: ProposedChange[] } {
  const next = { ...before, ...edit };
  // Only a top-level category can be popular.
  if (next.predecessorId != null) next.popular = false;
  const same =
    next.name === before.name &&
    next.predecessorId === before.predecessorId &&
    next.popular === before.popular;
  return { changes: same ? [] : [createChange('category', id, next)] };
}

/**
 * What the category form does with the picture, as one `category.images` change.
 * As the direct save: a file `imageUrl` wins over the field, an empty field
 * removes, no field keeps. The rest is as `productPictures`.
 */
async function categoryPictures(
  category: { id: string; imgUrl: string | null },
  { fields, hasFiles, uploads = [] }: HelperForm,
  authorId: string,
): Promise<HelperRequest> {
  // A file that would not be used is never dropped silently.
  if (
    (hasFiles && uploads.length === 0) ||
    uploads.length > 1 ||
    uploads.some(({ field }) => field !== 'imageUrl')
  ) {
    return NOT_COVERED;
  }
  const sent = fields.imageUrl?.[0];
  const shown = fields.imagesBase?.[0];
  const unchanged = sent == null || sent === (category.imgUrl ?? '');
  // The dialog posts a pasted link back on every save.
  if (!shown && uploads.length === 0 && unchanged) return { changes: [] };

  const target = {
    action: CATEGORY_IMAGES,
    itemType: 'category',
    itemId: category.id,
  };
  const found = await waitingPictures(target, authorId, shown);
  if (!('waiting' in found)) return found;
  const { waiting } = found;
  const live = category.imgUrl ? [category.imgUrl] : [];
  const base = waiting ? (waiting.newValue as string[]) : live;

  let next = base;
  let discard: (() => Promise<unknown>) | undefined;
  if (uploads.length > 0) {
    const kept = await keepUploads(authorId, {
      dropped: [],
      pasted: [],
      order: null,
      uploads: [{ token: fileToken(0), path: uploads[0].path }],
    });
    next = kept.refs;
    discard = kept.discard;
  } else if (sent != null) {
    next = sent ? [sent] : [];
    // Only links may be new: never a local path or someone else's upload.
    if (
      sent &&
      !live.includes(sent) &&
      !base.includes(sent) &&
      !isPastedUrl(sent)
    ) {
      return { status: 400, message: 'Picture not found' };
    }
  }
  if (sameList(next, live)) {
    return { changes: [], supersedes: waiting ? [waiting.id] : [] };
  }
  if (waiting && sameList(next, base)) return { changes: [] };
  return {
    changes: [{ ...target, field: 'images', newValue: next }],
    discard,
  };
}

/**
 * The category form's changes to the category itself, then its picture's. Last,
 * as that saves the upload: nothing else may refuse after it.
 */
async function withCategoryPicture(
  category: { id: string; imgUrl: string | null },
  changes: ProposedChange[],
  form: HelperForm,
  authorId: string,
): Promise<HelperRequest> {
  const pictures = await categoryPictures(category, form, authorId);
  if (!('changes' in pictures)) return pictures;
  return { ...pictures, changes: [...changes, ...pictures.changes] };
}

/**
 * `POST /api/category`: a new category or subcategory. Its picture is a change
 * of its own, approved after the category.
 */
export async function categoryCreateRequest(
  form: HelperForm,
  authorId: string,
): Promise<HelperRequest> {
  const { fields } = form;
  if (!only(fields, CATEGORY_FIELDS)) return NOT_COVERED;
  let predecessorId = fields.predecessorId?.[0] || null;
  if (predecessorId != null) {
    const parent = await thingOf(predecessorId, 'category', authorId);
    if ('gone' in parent) return { status: 404, message: CATEGORY_NOT_FOUND };
    if ('id' in parent) predecessorId = parent.id;
  }
  const id = newPlaceholderId();
  const create = createChange('category', id, {
    name: storedName(fields.name?.[0] ?? '{}'),
    predecessorId,
    popular: predecessorId == null && popularFlag(fields) === true,
  });
  return withCategoryPicture({ id, imgUrl: null }, [create], form, authorId);
}

/** `POST /api/brand` */
export async function brandCreateRequest(
  body: unknown,
): Promise<HelperRequest> {
  const { name } = (body ?? {}) as { name?: unknown };
  if (typeof name !== 'string' || !name) {
    return { status: 400, message: BRAND_NAME_REQUIRED };
  }
  if (!only(body as object, ['name'])) return NOT_COVERED;
  return {
    changes: [
      createChange('brand', newPlaceholderId(), { name: trimName(name) }),
    ],
  };
}

/** `PUT /api/category`: name, parent, the popular flag and the picture. */
export async function categoryEditRequest(
  categoryId: unknown,
  form: HelperForm,
  authorId: string,
): Promise<HelperRequest> {
  const { fields } = form;
  // `imagesBase`: the waiting picture the edit dialog showed.
  if (!only(fields, [...CATEGORY_FIELDS, 'imagesBase'])) return NOT_COVERED;
  const thing =
    typeof categoryId === 'string'
      ? await thingOf(categoryId, 'category', authorId)
      : null;
  if (thing && 'placeholder' in thing) {
    const name = fields.name?.[0];
    const parent = fields.predecessorId?.[0];
    const popular = popularFlag(fields);
    const { changes } = foldedCategory(
      thing.placeholder,
      thing.wanted as CategoryCreateValue,
      {
        ...(name == null ? {} : { name: storedName(name) }),
        ...(parent == null ? {} : { predecessorId: parent || null }),
        ...(popular == null ? {} : { popular }),
      },
    );
    // It has no live picture: only its own waiting one.
    return withCategoryPicture(
      { id: thing.placeholder, imgUrl: null },
      changes,
      form,
      authorId,
    );
  }
  const category =
    thing && 'id' in thing
      ? await dbClient.category.findFirst({
          where: { id: thing.id, deletedAt: null },
        })
      : null;
  if (category == null) return { status: 404, message: CATEGORY_NOT_FOUND };

  const target = { itemType: 'category', itemId: category.id };
  const changes: ProposedChange[] = [];
  const name = fields.name?.[0];
  if (name != null) {
    changes.push(
      ...localeChanges(
        { ...target, action: CATEGORY_RENAME },
        'name',
        category.name,
        name,
      ),
    );
  }
  const sentParent = fields.predecessorId?.[0];
  const parentId =
    sentParent == null ? category.predecessorId : sentParent || null;
  const moves = parentId !== category.predecessorId;
  // Before `popular`, which may depend on it.
  if (moves) {
    changes.push({
      ...target,
      action: CATEGORY_MOVE,
      field: 'parentId',
      newValue: parentId,
    });
  }
  const popular = popularFlag(fields);
  if (popular != null && !(moves && parentId != null)) {
    if (popular !== category.popular) {
      changes.push({
        ...target,
        action: CATEGORY_POPULAR,
        field: 'popular',
        newValue: popular,
      });
    }
  }
  return withCategoryPicture(category, changes, form, authorId);
}

/** `POST /api/category/hierarchy` */
export async function categoryHierarchyRequest(
  raw: unknown,
  authorId: string,
): Promise<HelperRequest> {
  const body = parseCategoryHierarchyBody(raw);
  if (body == null) return BAD_REQUEST;
  const thing = await thingOf(body.categoryId, 'category', authorId);
  if ('gone' in thing) return { status: 404, message: CATEGORY_NOT_FOUND };
  if ('placeholder' in thing) {
    if (body.action === 'reorderSibling') {
      return {
        status: 400,
        message: 'A new category can be reordered after approval',
      };
    }
    const before = thing.wanted as CategoryCreateValue;
    if (body.action === 'setParent') {
      return foldedCategory(thing.placeholder, before, {
        predecessorId: body.newPredecessorId || null,
      });
    }
    if (body.popular && before.predecessorId != null) {
      return {
        status: 400,
        message: 'Popular applies only to top-level categories',
      };
    }
    return foldedCategory(thing.placeholder, before, { popular: body.popular });
  }
  const target = { itemType: 'category', itemId: thing.id };

  if (body.action === 'reorderSibling') {
    const step = await categoryOrderStep(thing.id, body.direction, authorId);
    if (step.ok === false) {
      return { status: step.status, message: step.message };
    }
    return {
      changes: [
        {
          action: CATEGORY_REORDER,
          itemType: 'category',
          itemId: step.itemId,
          field: 'order',
          newValue: step.order,
        },
      ],
      withdraw: step.waitingId,
    };
  }
  if (body.action === 'setParent') {
    return {
      changes: [
        {
          ...target,
          action: CATEGORY_MOVE,
          field: 'parentId',
          newValue: body.newPredecessorId || null,
        },
      ],
    };
  }
  return {
    changes: [
      {
        ...target,
        action: CATEGORY_POPULAR,
        field: 'popular',
        newValue: body.popular,
      },
    ],
  };
}

/** `PUT /api/brand` */
export async function brandRenameRequest(
  body: unknown,
  authorId: string,
): Promise<HelperRequest> {
  const { id, name } = (body ?? {}) as { id?: unknown; name?: unknown };
  if (typeof id !== 'string' || typeof name !== 'string' || !id || !name) {
    return { status: 400, message: 'ID and Name are required' };
  }
  if (!only(body as object, ['id', 'name'])) return NOT_COVERED;
  const thing = await thingOf(id, 'brand', authorId);
  if ('placeholder' in thing) {
    const next = trimName(name);
    return {
      changes:
        next === (thing.wanted as BrandCreateValue).name
          ? []
          : [createChange('brand', thing.placeholder, { name: next })],
    };
  }
  const brand =
    'id' in thing
      ? await dbClient.brand.findUnique({
          where: { id: thing.id },
          select: { id: true },
        })
      : null;
  if (brand == null) return { status: 404, message: BRAND_NOT_FOUND };
  return {
    changes: [
      {
        action: BRAND_RENAME,
        itemType: 'brand',
        itemId: brand.id,
        field: 'name',
        newValue: trimName(name),
      },
    ],
  };
}

const deleteChange = (
  itemType: 'product' | 'category',
  itemId: string,
): ProposedChange => ({
  action: itemType === 'product' ? PRODUCT_DELETE : CATEGORY_DELETE,
  itemType,
  itemId,
  field: 'delete',
  newValue: true,
});

/**
 * Takes back a new thing of the author's own instead of deleting it. Its own
 * waiting pictures and fields go with it; anything else that waits under it has
 * to be withdrawn first.
 */
async function withdrawNewThing(
  thing: WaitingThing,
  what: 'product' | 'category',
): Promise<HelperRequest> {
  const others = (await waitingDependents(thing.rowId)).filter(
    (row) => row.itemId !== thing.placeholder,
  );
  return others.length > 0
    ? {
        status: 409,
        code: SUGGESTION_BLOCKED,
        message: `Other waiting changes use this new ${what}. Withdraw them first.`,
      }
    : { withdrawOnly: thing.rowId };
}

/** `DELETE /api/product?productId=` */
export async function productDeleteRequest(
  productId: unknown,
  authorId: string,
): Promise<HelperRequest> {
  const thing =
    typeof productId === 'string'
      ? await thingOf(productId, 'product', authorId)
      : null;
  if (thing && 'placeholder' in thing) {
    return withdrawNewThing(thing, 'product');
  }
  const product =
    thing && 'id' in thing
      ? await dbClient.product.findFirst({
          where: { id: thing.id, deletedAt: null },
          select: { id: true },
        })
      : null;
  if (product == null) return { status: 404, message: PRODUCT_NOT_FOUND };
  return { changes: [deleteChange('product', product.id)] };
}

/** `DELETE /api/category?categoryId=` */
export async function categoryDeleteRequest(
  categoryId: unknown,
  authorId: string,
): Promise<HelperRequest> {
  const thing =
    typeof categoryId === 'string'
      ? await thingOf(categoryId, 'category', authorId)
      : null;
  if (thing && 'placeholder' in thing) {
    return withdrawNewThing(thing, 'category');
  }
  const category =
    thing && 'id' in thing
      ? await dbClient.category.findFirst({
          where: { id: thing.id, deletedAt: null },
          select: { id: true },
        })
      : null;
  if (category == null) return { status: 404, message: CATEGORY_NOT_FOUND };
  return { changes: [deleteChange('category', category.id)] };
}

/**
 * `POST /api/product/restore`. Refuses with the codes a direct restore gives;
 * the category and brand left out are the ones the product had.
 */
export async function productRestoreRequest(into: {
  productId: string;
  categoryId?: string;
  brandId?: string;
}): Promise<HelperRequest> {
  const product = await dbClient.product.findUnique({
    where: { id: into.productId },
    select: { id: true, deletedAt: true, categoryId: true, brandId: true },
  });
  if (product == null) return { status: 404, message: PRODUCT_NOT_FOUND };
  if (product.deletedAt == null) {
    return { status: 409, message: PRODUCT_NOT_DELETED };
  }
  const categoryId = into.categoryId ?? product.categoryId;
  const category = await dbClient.category.findFirst({
    where: { id: categoryId, deletedAt: null },
    select: { id: true },
  });
  if (category == null) return { status: 404, message: CATEGORY_NOT_FOUND };
  const brandId = into.brandId ?? product.brandId;
  if (brandId == null) return { status: 400, message: 'brandRequired' };
  const brand = await dbClient.brand.findUnique({
    where: { id: brandId },
    select: { id: true },
  });
  if (brand == null) return { status: 400, message: BRAND_NOT_FOUND };
  return {
    changes: [
      {
        action: PRODUCT_RESTORE,
        itemType: 'product',
        itemId: product.id,
        field: 'restore',
        newValue: { categoryId, brandId },
      },
    ],
  };
}
