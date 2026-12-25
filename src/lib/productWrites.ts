import { syncBrandProductCount } from '@/lib/brandProductCount';
import { syncFallbackPrices } from '@/lib/cachedPriceSync';
import dbClient from '@/lib/dbClient';
import {
  initialOutOfStockFields,
  outOfStockCascade,
  setProductOutOfStock,
  syncProductOutOfStockFromPrices,
} from '@/lib/outOfStock';
import { recordPricesUpdated } from '@/lib/priceActivity';
import { getPrice } from '@/lib/priceWrites';
import type { FieldChange } from '@/lib/adminActivity';
import {
  recordProductCreated,
  recordProductDeleted,
  recordProductRestored,
  recordProductUpdated,
} from '@/lib/productActivity';
import { deleteUnusedProductImageFiles } from '@/lib/productImages';
import {
  hasPriceLinkConflict,
  mergePriceChanges,
  movePricesToProductCategory,
  ownedPriceIds,
  PRICE_TAKEN_MESSAGE,
  PriceLinkConflictError,
  reconcileProductPriceLinks,
} from '@/lib/productPriceLinks';
import {
  lockRecommendedList,
  RecommendedChange,
  RecommendedListFullError,
  recommendedListIsFull,
  setProductRecommended,
} from '@/lib/recommendedProducts';
import { Revalidatable, revalidateInBackground } from '@/lib/revalidate';
import {
  categoryListingPaths,
  productRevalidationPaths,
} from '@/lib/revalidateTargets';
import { isBlankLocaleName, trimLocaleName } from '@/lib/trimName';
import { RECOMMENDED_FULL_MESSAGE } from '@/pages/lib/constants';
import { baseCachedPriceFrom, storedPrice } from '@/pages/lib/priceDisplay';
import { slugify } from '@/pages/lib/utils';
import { parseVariantTag } from '@/pages/product/utils';
import { Prisma, Product } from '@prisma/client';

/**
 * Creating and editing products, shared by `/api/product` (the admin form,
 * which parses its multipart body into these inputs) and the MCP tools. Both
 * get the same checks and the same follow-up: price ownership, stock, brand
 * counts, the activity log and page revalidation. `res` is only used to
 * revalidate after the response (any `{ revalidate }` will do);
 * `activityMeta` is added to the activity log entries (the MCP tools mark
 * theirs `via: "mcp"`).
 */

/** Refusal messages other callers match on. The admin form shows them. */
export const PRODUCT_NOT_FOUND = 'Product not found';
export const CATEGORY_NOT_FOUND = 'Category not found';

// Derives the colors filter column from variant tags (referenced colorIds).
export function deriveVariantColumns(tags: string[]): { colors: string[] } {
  const colors = new Set<string>();
  tags.forEach((tag) => {
    const { colorId } = parseVariantTag(tag);
    if (colorId) colors.add(colorId);
  });
  return { colors: [...colors] };
}

async function brandFieldError(
  brandId: string | undefined,
): Promise<'brandRequired' | 'brandNotFound' | null> {
  if (!brandId) return 'brandRequired';
  const brand = await dbClient.brand.findUnique({
    where: { id: brandId },
    select: { id: true },
  });
  return brand ? null : 'brandNotFound';
}

type PriceLinkChange = Awaited<
  ReturnType<typeof reconcileProductPriceLinks>
>[number];

export interface ProductWriteResult {
  success: boolean;
  message?: string;
  status: number;
  data?: Product;
}

export type ProductWriteActor = {
  userId: string | undefined;
  activityMeta?: Prisma.InputJsonObject;
  /**
   * An approved Helper change (`createProduct` and `editProduct`): the log gets
   * just the product's entry, without rows for the prices the save moved.
   * `nameChange` puts a name edit in that entry whatever its language.
   */
  approval?: { nameChange?: FieldChange };
};

export type NewProduct = {
  /** The locale map as JSON, e.g. `{"en":"…","ru":"…"}`; `en` is required. */
  name: string;
  categoryId: string | undefined;
  brandId: string | undefined;
  /** The locale map as JSON, like `name`. */
  description?: string;
  tags: string[];
  videoUrls: string[];
  imgUrls: string[];
  /** The base price as `[priceId]`, or null for none. */
  price: string | null;
  isOutOfStock: boolean;
  isRecommended: boolean;
};

/** Refusals, as the status and the message the admin form shows. */
const refuse = (message: string, status: number): ProductWriteResult => ({
  success: false,
  message,
  status,
});

export type NewProductCheck =
  | {
      ok: true;
      name: string;
      slug: string;
      categoryId: string;
      brandId: string;
    }
  | { ok: false; message: string; status: number };

/**
 * Why a new product can't be made, or the columns that follow from its input.
 * A Helper's suggestion is checked with it too: `waiting` says the category or
 * brand named is one that still waits to be made.
 */
export async function checkNewProduct(
  input: Pick<NewProduct, 'name' | 'categoryId' | 'brandId' | 'price' | 'tags'>,
  waiting: { category?: boolean; brand?: boolean } = {},
): Promise<NewProductCheck> {
  const no = (message: string, status: number): NewProductCheck => ({
    ok: false,
    message,
    status,
  });
  const { categoryId, brandId } = input;

  const categoryOk =
    waiting.category ||
    (categoryId
      ? await dbClient.category.findFirst({
          where: { id: categoryId, deletedAt: null },
        })
      : null);
  if (!categoryOk || categoryId == null) return no(CATEGORY_NOT_FOUND, 404);

  const brandError = waiting.brand ? null : await brandFieldError(brandId);
  if (brandError || brandId == null) {
    return no(brandError ?? 'brandRequired', 400);
  }

  const name = trimLocaleName(input.name || '{}');
  const productEnglishName = JSON.parse(name)?.en;
  if (!productEnglishName) return no('englishNameRequired', 400);

  const slug = slugify(productEnglishName);
  if (!slug) return no('invalidSlugError', 400);
  if (slug.length > 80) return no('slugTooLongError', 400);

  const existingProduct = await dbClient.product.findUnique({
    where: { slug },
  });
  if (existingProduct) return no('duplicateProductError', 400);

  const linked = ownedPriceIds(storedPrice(input.price), input.tags);
  if (await hasPriceLinkConflict(dbClient, null, [], linked)) {
    return no(PRICE_TAKEN_MESSAGE, 409);
  }
  return { ok: true, name, slug, categoryId, brandId };
}

export async function createProduct(
  actor: ProductWriteActor,
  input: NewProduct,
  res: Revalidatable,
): Promise<ProductWriteResult> {
  const checked = await checkNewProduct(input);
  if (checked.ok === false) return refuse(checked.message, checked.status);
  const { name, slug: productSlug, categoryId, brandId } = checked;

  const basePrice = storedPrice(input.price);
  const basePriceRow = await getPrice(basePrice);
  const cachedPrice = baseCachedPriceFrom(basePrice, basePriceRow);
  const productTags = input.tags;
  const variantColumns = deriveVariantColumns(productTags);

  const linkedPriceIds = ownedPriceIds(basePrice, productTags);

  const wantsRecommended = input.isRecommended;
  if (wantsRecommended && (await recommendedListIsFull(dbClient))) {
    return refuse(RECOMMENDED_FULL_MESSAGE, 400);
  }

  let product: Product;
  let priceLinkChanges: PriceLinkChange[];
  try {
    [product, priceLinkChanges] = await dbClient.$transaction(async (tx) => {
      if (wantsRecommended) await lockRecommendedList(tx);
      let created = await tx.product.create({
        data: {
          name,
          slug: productSlug,
          categoryId,
          brandId,
          description: input.description || null,
          tags: productTags,
          colors: {
            connect: variantColumns.colors.map((id) => ({ id })),
          },
          videoUrls: input.videoUrls,
          imgUrls: input.imgUrls,
          price: basePrice,
          cachedPrice,
          // A product can be created already sold out. The timestamp
          // travels with the flag so the retention job, which ignores
          // rows without one, can see it from day one.
          ...initialOutOfStockFields(input.isOutOfStock),
        },
      });
      if (wantsRecommended) {
        await setProductRecommended(tx, created.id, true);
        created = await tx.product.findUniqueOrThrow({
          where: { id: created.id },
        });
      }
      return [
        created,
        await reconcileProductPriceLinks(tx, created.id, [], linkedPriceIds),
      ];
    });
  } catch (error) {
    if (error instanceof RecommendedListFullError) {
      return refuse(RECOMMENDED_FULL_MESSAGE, 400);
    }
    if (!(error instanceof PriceLinkConflictError)) throw error;
    return refuse(PRICE_TAKEN_MESSAGE, 409);
  }

  await syncFallbackPrices();

  // The claimed prices start out with their own stock state. A product
  // created sold out pushes its state down onto them; otherwise its state
  // is derived from them, as for any other change of ownership.
  if (priceLinkChanges.length > 0) {
    if (product.outOfStockAt != null) {
      await setProductOutOfStock(product.id, true);
    } else {
      await syncProductOutOfStockFromPrices(product.id);
    }
    product = await dbClient.product.findUniqueOrThrow({
      where: { id: product.id },
    });
  }

  if (product.brandId) {
    await syncBrandProductCount(product.brandId);
  }

  const created = product;
  recordProductCreated(actor.userId, created, actor.activityMeta).catch(
    () => undefined,
  );
  if (actor.approval == null) {
    recordPricesUpdated(
      actor.userId,
      priceLinkChanges,
      actor.activityMeta,
    ).catch(() => undefined);
  }
  revalidateInBackground(res, () => productRevalidationPaths([created.id]));

  return { success: true, data: created, status: 200 };
}

/**
 * What an edit changes; a field left out stays as it is. The admin form
 * posts most fields on every save, the MCP tools one or two.
 */
export type ProductEdit = {
  categoryId?: string;
  /** The locale map as JSON. */
  name?: string;
  /** The locale map as JSON; null clears it. */
  description?: string | null;
  /** The base price as `[priceId]`; null clears it. */
  price?: string | null;
  brandId?: string;
  tags?: string[];
  videoUrls?: string[];
  isOutOfStock?: boolean;
  isRecommended?: boolean;
  /**
   * The new image list from the current one, and the images it drops (their
   * files go once the save has landed). Left out, the images stay as they are.
   */
  images?: (current: string[]) => { imgUrls: string[]; removed: string[] };
};

export async function editProduct(
  actor: ProductWriteActor,
  productId: string,
  edit: ProductEdit,
  res: Revalidatable,
): Promise<ProductWriteResult> {
  const data: Partial<Product> = {};
  let colorsUpdate: Prisma.ProductUpdateInput['colors'];
  if (edit.categoryId) {
    data.categoryId = edit.categoryId;
  }
  if (edit.name !== undefined) {
    if (isBlankLocaleName(edit.name)) {
      return refuse('englishNameRequired', 400);
    }
    data.name = trimLocaleName(edit.name);
  }
  if (edit.description !== undefined) {
    data.description = edit.description;
  }
  if (edit.price !== undefined) {
    // Empty clears the base price; the form always posts the field.
    data.price = storedPrice(edit.price);
    const basePriceRow = await getPrice(data.price);
    data.cachedPrice = baseCachedPriceFrom(data.price, basePriceRow);
  }
  if (edit.brandId !== undefined) {
    const brandError = await brandFieldError(edit.brandId);
    if (brandError) {
      return refuse(brandError, 400);
    }
    data.brandId = edit.brandId;
  }
  if (edit.tags !== undefined) {
    data.tags = edit.tags;
    colorsUpdate = {
      set: deriveVariantColumns(edit.tags).colors.map((id) => ({ id })),
    };
  }
  if (edit.videoUrls !== undefined) {
    data.videoUrls = edit.videoUrls;
  }
  // Not folded into `data`: out-of-stock has to cascade to the product's
  // connected prices and stamp `outOfStockAt` only on a real transition,
  // both of which setProductOutOfStock owns. Applied after the main update,
  // and only when the flag really moved — the form posts this field on
  // every save, so its presence says nothing about the admin's intent.
  const requestedOutOfStock = edit.isOutOfStock;
  // Optional, unlike the stock flag: the form only posts it when the admin
  // flipped the switch, so a stale prefill can't undo a change made on the
  // recommended screen in the meantime.
  const requestedRecommended = edit.isRecommended;

  const currProduct = await dbClient.product.findFirst({
    where: {
      id: productId,
      deletedAt: null,
    },
  });
  if (currProduct == null) {
    console.error(
      'src/lib/productWrites.ts',
      'Product not found',
      `Method: PUT`,
      `productId: ${productId}`,
    );
    return refuse(PRODUCT_NOT_FOUND, 404);
  }

  const outOfStockUpdate = outOfStockCascade(
    requestedOutOfStock,
    currProduct.outOfStockAt != null,
  );

  // Checked before anything is written; the transaction re-checks under
  // the list lock.
  if (
    requestedRecommended === true &&
    currProduct.recommendedOrder == null &&
    (await recommendedListIsFull(dbClient))
  ) {
    return refuse(RECOMMENDED_FULL_MESSAGE, 400);
  }

  // Ownership is only reconciled when the save carries the references it
  // follows. The products overview posts category/brand/stock alone, and
  // must not release prices on a product whose references it never saw.
  const priceLinksTouched = data.price !== undefined || data.tags != null;
  const previousPriceIds = ownedPriceIds(currProduct.price, currProduct.tags);
  const nextPriceIds = ownedPriceIds(
    data.price !== undefined ? data.price : currProduct.price,
    data.tags ?? currProduct.tags,
  );
  // Checked before anything is written.
  if (
    priceLinksTouched &&
    (await hasPriceLinkConflict(
      dbClient,
      currProduct.id,
      previousPriceIds,
      nextPriceIds,
    ))
  ) {
    return refuse(PRICE_TAKEN_MESSAGE, 409);
  }

  // Their files go once the save has landed (below), not before: a failed
  // save can't bring deleted files back.
  let removedImgUrls: string[] = [];
  if (edit.images != null) {
    const images = edit.images(currProduct.imgUrls);
    data.imgUrls = images.imgUrls;
    removedImgUrls = images.removed;
  }

  if (data.categoryId) {
    const catOk = await dbClient.category.findFirst({
      where: { id: data.categoryId, deletedAt: null },
    });
    if (!catOk) {
      return refuse(CATEGORY_NOT_FOUND, 404);
    }
  }

  let product: Product;
  let priceLinkChanges: PriceLinkChange[];
  let recommendedChange: RecommendedChange | null;
  try {
    [product, priceLinkChanges, recommendedChange] =
      await dbClient.$transaction(async (tx) => {
        if (requestedRecommended != null) await lockRecommendedList(tx);
        let updated = await tx.product.update({
          where: {
            id: productId,
          },
          data: { ...data, ...(colorsUpdate && { colors: colorsUpdate }) },
        });
        const movedOnList =
          requestedRecommended == null
            ? null
            : await setProductRecommended(tx, updated.id, requestedRecommended);
        if (movedOnList != null) {
          updated = await tx.product.findUniqueOrThrow({
            where: { id: updated.id },
          });
        }
        const linkChanges = priceLinksTouched
          ? await reconcileProductPriceLinks(
              tx,
              updated.id,
              previousPriceIds,
              nextPriceIds,
            )
          : [];
        // After the reconcile, so the prices this save claims move along
        // and the ones it releases stay where they were.
        const categoryMoves =
          updated.categoryId !== currProduct.categoryId
            ? await movePricesToProductCategory(
                tx,
                updated.id,
                updated.categoryId,
              )
            : [];
        return [
          updated,
          mergePriceChanges(linkChanges, categoryMoves),
          movedOnList,
        ];
      });
  } catch (error) {
    if (error instanceof RecommendedListFullError) {
      return refuse(RECOMMENDED_FULL_MESSAGE, 400);
    }
    if (!(error instanceof PriceLinkConflictError)) throw error;
    return refuse(PRICE_TAKEN_MESSAGE, 409);
  }

  // A price that only changed category says nothing about stock.
  const ownerMoved = priceLinkChanges.some(
    ({ before, after }) => before.productId !== after.productId,
  );
  // Runs after the reconcile, so a cascade reaches exactly the prices the
  // product owns once this save lands. Without one, a change of ownership
  // re-derives the product the same way PUT /api/prices does.
  if (outOfStockUpdate != null) {
    await setProductOutOfStock(product.id, outOfStockUpdate);
  } else if (ownerMoved) {
    await syncProductOutOfStockFromPrices(product.id);
  }
  if (outOfStockUpdate != null || ownerMoved) {
    // Re-read so the response carries the flag and timestamp the cascade
    // settled on rather than the pre-cascade row.
    product = await dbClient.product.findUniqueOrThrow({
      where: { id: product.id },
    });
  }

  await syncFallbackPrices();

  // The count only follows which brand a product is under (and its soft
  // delete, which an edit never touches), so only a brand change moves it.
  if (product.brandId !== currProduct.brandId) {
    await Promise.all([
      syncBrandProductCount(currProduct.brandId),
      syncBrandProductCount(product.brandId),
    ]);
  }

  // Kept while another product still shows the same file.
  await Promise.all(removedImgUrls.map(deleteUnusedProductImageFiles));

  const edited = product;
  recordProductUpdated(
    actor.userId,
    currProduct,
    edited,
    recommendedChange ?? undefined,
    actor.activityMeta,
    actor.approval?.nameChange,
  ).catch(() => undefined);
  if (actor.approval == null) {
    recordPricesUpdated(
      actor.userId,
      priceLinkChanges,
      actor.activityMeta,
    ).catch(() => undefined);
  }
  // Both categories: the listing the product left loses a card, the one it
  // joined gains one. The old category is deduped away when the product
  // didn't move.
  revalidateInBackground(res, async () => [
    ...(await productRevalidationPaths([edited.id])),
    ...(await categoryListingPaths([currProduct.categoryId])),
  ]);

  return { success: true, data: edited, status: 200 };
}

/** Refusal codes of the delete and restore writes. */
export const PRODUCT_HAS_ACTIVE_BANNER = 'productHasActiveBanner';
export const PRODUCT_NOT_DELETED = 'productNotDeleted';

/**
 * Soft-deletes a product and empties it from every cart. An active promo
 * banner leading to it blocks the delete, so no banner points at a 404.
 */
export async function deleteProduct(
  actor: ProductWriteActor,
  productId: string,
  res: Revalidatable,
): Promise<ProductWriteResult> {
  const existing = await dbClient.product.findFirst({
    where: { id: productId, deletedAt: null },
    select: { id: true, brandId: true, name: true },
  });
  if (existing == null) return refuse(PRODUCT_NOT_FOUND, 404);

  const activeBanner = await dbClient.promoBanner.findFirst({
    where: { deletedAt: null, isActive: true, redirectProductId: existing.id },
    select: { id: true },
  });
  if (activeBanner) return refuse(PRODUCT_HAS_ACTIVE_BANNER, 409);

  const now = new Date();
  await dbClient.$transaction([
    dbClient.product.update({
      where: { id: existing.id },
      data: { deletedAt: now, recommendedOrder: null, listingRank: null },
    }),
    dbClient.cartItem.deleteMany({ where: { productId: existing.id } }),
  ]);

  recordProductDeleted(actor.userId, existing, actor.activityMeta);
  if (existing.brandId) await syncBrandProductCount(existing.brandId);

  // The lookup is unscoped by `deletedAt`, so the now soft-deleted row still
  // resolves, which is what rebuilds its cached page into a 404.
  revalidateInBackground(res, () => productRevalidationPaths([existing.id]));
  return { success: true, status: 200 };
}

/**
 * Brings a soft-deleted product back. Its category must be active, or
 * `categoryId` must name an active one to put it in instead; likewise its
 * brand. A product still out of stock restarts its out-of-stock clock, or the
 * nightly job that retired it after a year would retire it again at once.
 * Carts emptied by the delete stay empty.
 */
export async function restoreProduct(
  actor: ProductWriteActor,
  productId: string,
  into: { categoryId?: string; brandId?: string },
  res: Revalidatable,
): Promise<ProductWriteResult> {
  const product = await dbClient.product.findUnique({
    where: { id: productId },
    select: {
      id: true,
      name: true,
      deletedAt: true,
      categoryId: true,
      brandId: true,
      outOfStockAt: true,
    },
  });
  if (product == null) return refuse(PRODUCT_NOT_FOUND, 404);
  if (product.deletedAt == null) return refuse(PRODUCT_NOT_DELETED, 409);

  const categoryId = into.categoryId ?? product.categoryId;
  const category =
    categoryId != null
      ? await dbClient.category.findFirst({
          where: { id: categoryId, deletedAt: null },
          select: { id: true },
        })
      : null;
  if (category == null) return refuse(CATEGORY_NOT_FOUND, 404);

  const brandId = into.brandId ?? product.brandId ?? undefined;
  const brandError = await brandFieldError(brandId);
  if (brandError) return refuse(brandError, 400);

  const restored = await dbClient.product.update({
    where: { id: product.id },
    data: {
      deletedAt: null,
      categoryId,
      brandId,
      ...(product.outOfStockAt != null ? { outOfStockAt: new Date() } : {}),
    },
  });

  recordProductRestored(actor.userId, restored, actor.activityMeta);
  const brandIds = new Set([product.brandId, brandId]);
  await Promise.all([...brandIds].map((id) => syncBrandProductCount(id)));
  revalidateInBackground(res, async () => [
    ...(await productRevalidationPaths([product.id])),
    ...(await categoryListingPaths([product.categoryId, categoryId])),
  ]);
  return { success: true, status: 200, data: restored };
}
