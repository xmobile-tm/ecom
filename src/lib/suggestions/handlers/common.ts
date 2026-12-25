import dbClient from '@/lib/dbClient';
import { BIG_CHANGE_RATIO } from '@/lib/priceSheetPlan';

import { CREATE_FIELD, waitingCreation } from '../placeholders';
import type { Json, ProposedChange, SuggestionTarget } from '../types';

/**
 * What the handlers share: action names and target shapes (the route gate
 * builds its changes from these), lock and scope keys, and the i18n keys used
 * on the cards.
 */

/**
 * `itemType` "product", `itemId` the product id. `product.edit` fields:
 * "name.<locale>" (string|null, never empty for en), "brandId" (string),
 * "price" (the base price's id, or null), "tags", "videoUrls" (string[]).
 */
export const PRODUCT_EDIT = 'product.edit';
/** Field "description.<locale>", string|null. */
export const PRODUCT_DESCRIPTION = 'product.description';
/** Field "categoryId", string. */
export const PRODUCT_CATEGORY = 'product.category';
/** Field "stock", true means out of stock. */
export const PRODUCT_STOCK = 'product.stock';
/** Field "images", the whole list of the product's images, in order. */
export const PRODUCT_IMAGES = 'product.images';
/**
 * `itemType` "category", field "images": the category's picture as a list of
 * none or one.
 */
export const CATEGORY_IMAGES = 'category.images';
/**
 * `itemType` "price". Fields: "amount" (only the edited keys of
 * {price, priceInTmt, displayPriceTmt}), "name", "salePriceTmt" (string|null),
 * "isOutOfStock" (boolean), "productId" (string|null).
 */
export const PRICE_EDIT = 'price.edit';
/** Field "delete", value `true`. */
export const PRICE_DELETE = 'price.delete';

/**
 * `itemType` "category", `itemId` the category id. Field "name.<locale>"
 * (string|null, never empty for en).
 */
export const CATEGORY_RENAME = 'category.rename';
/** Field "parentId", string|null (null is the top level). */
export const CATEGORY_MOVE = 'category.move';
/** Field "popular", boolean. */
export const CATEGORY_POPULAR = 'category.popular';
/**
 * `itemType` "category", `itemId` the parent's id or CATEGORY_ROOT. Field
 * "order", the child ids in the wanted order.
 */
export const CATEGORY_REORDER = 'category.reorder';
export const CATEGORY_ROOT = 'root';
/** `itemType` "brand", field "name", string. */
export const BRAND_RENAME = 'brand.rename';

/** `itemType` "product", field "delete", value `true`. */
export const PRODUCT_DELETE = 'product.delete';
/** `itemType` "category", field "delete", value `true`: with all inside it. */
export const CATEGORY_DELETE = 'category.delete';
/**
 * `itemType` "product", field "restore", value `ProductRestoreValue`: where the
 * deleted product comes back to.
 */
export const PRODUCT_RESTORE = 'product.restore';

export type ProductRestoreValue = { categoryId: string; brandId: string };

/**
 * New things: `itemId` a placeholder, field CREATE_FIELD. A category's value is
 * {name: stored locale map, predecessorId: string|null, popular: boolean}; a
 * brand's is {name: string}.
 */
export const CATEGORY_CREATE = 'category.create';
export const BRAND_CREATE = 'brand.create';

/**
 * A new price, as `PriceCreateValue`. A null `priceInTmt` is worked out from
 * the dollars at the rate in force when it is approved.
 */
export const PRICE_CREATE = 'price.create';

/**
 * A new product without images, as `ProductCreateValue`: what `createProduct`
 * takes, less the images and the recommended flag.
 */
export const PRODUCT_CREATE = 'product.create';

export type ProductCreateValue = {
  /** The locale map as it is stored. */
  name: string;
  categoryId: string;
  brandId: string;
  description: string | null;
  tags: string[];
  videoUrls: string[];
  /** The base price as "[priceId]", or null. */
  price: string | null;
  isOutOfStock: boolean;
};

export type PriceCreateValue = {
  name: string;
  price: string;
  priceInTmt: string | null;
  displayPriceTmt: string | null;
  salePriceTmt: string | null;
  categoryId: string | null;
  productId: string | null;
  dollarRateId: number | null;
  /** Set on the waiting price later; a new one is otherwise in stock. */
  isOutOfStock?: boolean;
};

export type CategoryCreateValue = {
  name: string;
  predecessorId: string | null;
  popular: boolean;
};
export type BrandCreateValue = { name: string };

/**
 * The wanted value of a waiting creation of this kind of thing, from this Save
 * (`alongside`) or stored; null when there is none. Whose it is, the engine
 * checks.
 */
export async function waitingThing(
  placeholderId: string,
  itemType: 'category' | 'brand' | 'product' | 'price',
  alongside: ProposedChange[] = [],
): Promise<unknown> {
  const unsaved = alongside.find(
    (change) =>
      change.itemId === placeholderId && change.field === CREATE_FIELD,
  );
  const found = unsaved ?? (await waitingCreation(placeholderId));
  return found?.itemType === itemType ? found.newValue : null;
}

/** What each new thing was to be, waiting or not, for the cards. */
export async function creationValues(
  placeholderIds: string[],
): Promise<Map<string, Json>> {
  if (placeholderIds.length === 0) return new Map();
  const rows = await dbClient.suggestion.findMany({
    where: { itemId: { in: placeholderIds }, field: CREATE_FIELD },
    orderBy: { createdAt: 'asc' },
    select: { itemId: true, newValue: true },
  });
  // A corrected one comes last and wins.
  return new Map(rows.map((row) => [row.itemId, row.newValue]));
}

/** i18n keys of the cards' labels, fixed words and warnings. */
export const APPROVAL = {
  name: 'approvalFieldName',
  description: 'approvalFieldDescription',
  brand: 'approvalFieldBrand',
  category: 'approvalFieldCategory',
  stock: 'approvalFieldStock',
  basePrice: 'approvalFieldBasePrice',
  variants: 'approvalFieldVariants',
  videos: 'approvalFieldVideos',
  priceUsd: 'approvalFieldPriceUsd',
  priceTmt: 'approvalFieldPriceTmt',
  shownPrice: 'approvalFieldShownPrice',
  salePrice: 'approvalFieldSalePrice',
  product: 'approvalFieldProduct',
  inStock: 'approvalInStock',
  outOfStock: 'approvalOutOfStock',
  none: 'approvalNone',
  gone: 'approvalItemGone',
  bigChange: 'approvalWarningBigChange',
  nearZero: 'approvalWarningNearZero',
  noPrice: 'approvalWarningNoPrice',
  halfDone: 'approvalFailedHalfDone',
  saleStops: 'approvalWarningSaleStops',
  deletes: 'approvalWarningDelete',
  parentCategory: 'approvalFieldParentCategory',
  topLevel: 'approvalTopLevel',
  popular: 'approvalFieldPopular',
  isPopular: 'approvalPopular',
  notPopular: 'approvalNotPopular',
  order: 'approvalFieldOrder',
  popularCleared: 'approvalWarningPopularCleared',
  noImage: 'approvalWarningNoImage',
  imagesAdded: 'approvalImagesAdded',
  imagesRemoved: 'approvalImagesRemoved',
  imagesReordered: 'approvalImagesReordered',
  imagesMain: 'approvalImagesMain',
  subcategories: 'approvalFieldSubcategories',
  products: 'approvalFieldProducts',
  cartLines: 'approvalFieldCartLines',
  state: 'approvalFieldState',
  restored: 'approvalRestored',
  deletesProduct: 'approvalWarningDeleteProduct',
  deletesCategory: 'approvalWarningDeleteCategory',
} as const;

/** "type:id:field", the lock every suggestion holds. */
export const fieldLock = ({ itemType, itemId, field }: SuggestionTarget) =>
  `${itemType}:${itemId}:${field}`;

/** Which product a price belongs to, however it is changed. */
export const priceOwnerLock = (priceId: string) => `price-owner:${priceId}`;

/** A price's stock, shared with its product's stock. */
export const priceStockLock = (priceId: string) => `stock:price:${priceId}`;

/** "category:<id>" for each category and all their ancestors. */
export async function categoryScopeKeys(
  ids: (string | null | undefined)[],
): Promise<string[]> {
  const found = new Set<string>();
  let next = ids.filter((id): id is string => id != null);
  // A depth cap, in case a cycle ever slips into the data.
  for (let depth = 0; next.length > 0 && depth < 20; depth += 1) {
    next.forEach((id) => found.add(id));
    // eslint-disable-next-line no-await-in-loop
    const rows = await dbClient.category.findMany({
      where: { id: { in: next } },
      select: { predecessorId: true },
    });
    next = rows
      .map((row) => row.predecessorId)
      .filter((id): id is string => id != null && !found.has(id));
  }
  return [...found].map((id) => `category:${id}`);
}

/** The products and their categories, up to the top. */
export async function productScopeKeys(
  productIds: (string | null | undefined)[],
): Promise<string[]> {
  const ids = [...new Set(productIds.filter((id): id is string => id != null))];
  if (ids.length === 0) return [];
  const rows = await dbClient.product.findMany({
    where: { id: { in: ids } },
    select: { categoryId: true },
  });
  return [
    ...ids.map((id) => `product:${id}`),
    ...(await categoryScopeKeys(rows.map((row) => row.categoryId))),
  ];
}

export const textOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** Equal texts: outer spaces and "" against null don't count. */
export const sameText = (a: unknown, b: unknown): boolean =>
  textOrNull(a) === textOrNull(b);

export const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

/** Below one dollar or manat is taken for a typing mistake. */
const NEAR_ZERO = 1;

export const isBigChange = (from: unknown, to: unknown): boolean => {
  const before = Number(textOrNull(from));
  const after = Number(textOrNull(to));
  if (!(before > 0) || textOrNull(to) == null || !Number.isFinite(after)) {
    return false;
  }
  // toFixed absorbs float noise, so exactly 30% counts.
  return (
    parseFloat((Math.abs(after - before) / before).toFixed(6)) >=
    BIG_CHANGE_RATIO
  );
};

export const isNearZero = (value: unknown): boolean =>
  textOrNull(value) != null && Number(value) < NEAR_ZERO;
