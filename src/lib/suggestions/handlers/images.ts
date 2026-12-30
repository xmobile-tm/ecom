/* eslint-disable no-restricted-syntax, no-await-in-loop -- pictures are
   published one at a time: each takes much memory on a small VM. */
import { categoryLabel } from '@/lib/categoryActivity';
import { deleteUnusedCategoryImage } from '@/lib/categoryImage';
import { CATEGORY_NOT_FOUND, editCategory } from '@/lib/categoryWrites';
import dbClient from '@/lib/dbClient';
import { deleteUnusedProductImageFiles } from '@/lib/productImages';
import {
  editProduct,
  PRODUCT_NOT_FOUND,
  ProductWriteResult,
} from '@/lib/productWrites';
import { isRemoteImageUrl } from '@/pages/lib/mediaUrls';
import type { Suggestion } from '@prisma/client';

import { isPlaceholder } from '../placeholders';
import type {
  ApplyContext,
  Json,
  SuggestionDescription,
  SuggestionHandler,
  SuggestionTarget,
  ValidateStage,
  ProposedChange,
} from '../types';
import { isWaitingRef, waitingImageExists } from '../waitingImageFiles';
import {
  publishWaitingCategoryImage,
  publishWaitingProductImage,
  WaitingImageError,
} from '../waitingImages';
import {
  APPROVAL,
  CATEGORY_IMAGES,
  categoryScopeKeys,
  creationValues,
  fieldLock,
  isStringList,
  PRODUCT_IMAGES,
  waitingThing,
} from './common';

/**
 * A Helper's image changes: one suggestion (field "images") holding the whole
 * wanted list, in order. Entries are images the thing already has, pasted
 * http(s) links and `waiting:` pictures, which are published on approval.
 *
 * A thing still waiting to be made (`itemId` is a placeholder) has no pictures
 * yet: its images are a child of its creation, never an empty list, and are
 * applied to the made thing once that is approved.
 */

const PICTURE_NOT_FOUND = 'Picture not found';
const IMAGES_CHANGED = 'approvalCheckFailed';

/** What differs between the kinds of thing that have pictures. */
type ImageOwner = {
  action: string;
  notFound: string;
  /** Only one picture, so no order and no main one. */
  single?: boolean;
  /** The shop hides one without pictures. */
  hiddenWithoutImage?: boolean;
  /** Null when the thing is gone. */
  read(id: string): Promise<{ images: string[]; scopeKeys: string[] } | null>;
  /** For the cards: a deleted thing keeps its name. */
  label(id: string): Promise<{ name: string; images: string[] } | null>;
  /** Makes a waiting picture a stored one and returns its path. */
  publish(ref: string): Promise<string>;
  /** Removes a published file again, unless something shows it. */
  discard(storedPath: string): Promise<unknown>;
  /**
   * Saves the list with the code a direct admin change uses. Refuses, writing
   * nothing, if the images are no longer `before`.
   */
  save(
    id: string,
    before: string[],
    images: string[],
    context: ApplyContext,
  ): Promise<Pick<ProductWriteResult, 'success' | 'message'>>;
};

class ImagesChangedError extends Error {}

const product: ImageOwner = {
  action: PRODUCT_IMAGES,
  notFound: PRODUCT_NOT_FOUND,
  hiddenWithoutImage: true,

  async read(id) {
    const found = await dbClient.product.findFirst({
      where: { id, deletedAt: null },
      select: { imgUrls: true, categoryId: true },
    });
    return (
      found && {
        images: found.imgUrls,
        scopeKeys: [
          `product:${id}`,
          ...(await categoryScopeKeys([found.categoryId])),
        ],
      }
    );
  },

  async label(id) {
    const found = await dbClient.product.findUnique({
      where: { id },
      select: { name: true, imgUrls: true },
    });
    return found && { name: categoryLabel(found.name), images: found.imgUrls };
  },

  publish: (ref) => publishWaitingProductImage(ref),
  discard: (storedPath) => deleteUnusedProductImageFiles(storedPath),

  async save(id, before, images, context) {
    try {
      return await editProduct(
        {
          userId: context.actor.id,
          activityMeta: context.activityMeta,
          approval: {},
        },
        id,
        {
          images: (current) => {
            // Publishing takes a while: an admin may have saved meanwhile.
            if (JSON.stringify(current) !== JSON.stringify(before)) {
              throw new ImagesChangedError();
            }
            return {
              imgUrls: images,
              removed: current.filter((url) => !images.includes(url)),
            };
          },
        },
        context.revalidator,
      );
    } catch (error) {
      // Thrown before anything is written.
      if (!(error instanceof ImagesChangedError)) throw error;
      return { success: false, message: IMAGES_CHANGED };
    }
  },
};

const category: ImageOwner = {
  action: CATEGORY_IMAGES,
  notFound: CATEGORY_NOT_FOUND,
  single: true,

  async read(id) {
    const found = await dbClient.category.findFirst({
      where: { id, deletedAt: null },
      select: { imgUrl: true },
    });
    return (
      found && {
        images: found.imgUrl ? [found.imgUrl] : [],
        scopeKeys: await categoryScopeKeys([id]),
      }
    );
  },

  async label(id) {
    const found = await dbClient.category.findUnique({
      where: { id },
      select: { name: true, imgUrl: true },
    });
    return (
      found && {
        name: categoryLabel(found.name),
        images: found.imgUrl ? [found.imgUrl] : [],
      }
    );
  },

  publish: (ref) => publishWaitingCategoryImage(ref),
  discard: (storedPath) => deleteUnusedCategoryImage(storedPath),

  async save(id, before, images, context) {
    let removed: string | null = null;
    try {
      const result = await editCategory(
        {
          userId: context.actor.id,
          activityMeta: context.activityMeta,
          approval: {},
        },
        id,
        {
          image: async (existing) => {
            if ((existing.imgUrl || null) !== (before[0] ?? null)) {
              throw new ImagesChangedError();
            }
            removed = existing.imgUrl;
            return images[0] ?? null;
          },
        },
        context.revalidator,
      );
      // As the direct save: the file stays if another category uses it.
      if (result.success && removed != null) {
        await deleteUnusedCategoryImage(removed);
      }
      return result;
    } catch (error) {
      // Thrown before anything is written.
      if (!(error instanceof ImagesChangedError)) throw error;
      return { success: false, message: IMAGES_CHANGED };
    }
  },
};

/** By `itemType`. */
const OWNERS: Record<string, ImageOwner> = { product, category };

/** A pasted link, as opposed to a path on our own disk. */
export function isPastedUrl(value: string): boolean {
  if (!isRemoteImageUrl(value) || /\s/.test(value)) return false;
  try {
    return new URL(value).hostname !== '';
  } catch {
    return false;
  }
}

/** The thing's pictures now; a not yet made one has none. */
async function readOwner({ itemType, itemId }: SuggestionTarget) {
  return isPlaceholder(itemId)
    ? // The engine adds everything its creation is inside of.
      { images: [] as string[], scopeKeys: [`${itemType}:${itemId}`] }
    : OWNERS[itemType]?.read(itemId);
}

async function labelOf({ itemType, itemId }: SuggestionTarget) {
  if (!isPlaceholder(itemId)) return OWNERS[itemType].label(itemId);
  const wanted = (await creationValues([itemId])).get(itemId) as
    | { name: string }
    | undefined;
  return wanted
    ? { name: categoryLabel(wanted.name), images: [] as string[] }
    : null;
}

async function validate(
  target: SuggestionTarget,
  value: Json,
  _stage: ValidateStage,
  alongside?: ProposedChange[],
): Promise<string | null> {
  const owner = OWNERS[target.itemType];
  if (!owner || target.field !== 'images') return 'Unknown field';
  if (!isStringList(value) || new Set(value).size !== value.length) {
    return 'emptyField';
  }
  if (owner.single && value.length > 1) return 'emptyField';
  if (isPlaceholder(target.itemId)) {
    // Nothing to remove: taking the pictures back is withdrawing this.
    if (value.length === 0) return 'emptyField';
    const wanted = await waitingThing(
      target.itemId,
      target.itemType as 'category' | 'product',
      alongside,
    );
    if (!wanted) return owner.notFound;
  }
  const found = await readOwner(target);
  if (!found) return owner.notFound;
  // A correction sends raw JSON: no other local path may ever get in.
  for (const entry of value) {
    if (isWaitingRef(entry)) {
      if (!(await waitingImageExists(entry))) return PICTURE_NOT_FOUND;
    } else if (!found.images.includes(entry) && !isPastedUrl(entry)) {
      return PICTURE_NOT_FOUND;
    }
  }
  return null;
}

async function apply(
  target: SuggestionTarget,
  value: Json,
  context: ApplyContext,
) {
  const owner = OWNERS[target.itemType];
  const found = await owner.read(target.itemId);
  if (!found) return { ok: false as const, reason: owner.notFound };

  const published: string[] = [];
  // Safe after a half-done save too: a file something shows is kept.
  const discard = () => Promise.all(published.map(owner.discard));
  const images: string[] = [];
  try {
    for (const entry of value as string[]) {
      if (isWaitingRef(entry)) {
        const stored = await owner.publish(entry);
        published.push(stored);
        images.push(stored);
      } else {
        images.push(entry);
      }
    }
  } catch (error) {
    // Nothing is saved yet, so the card can stay waiting.
    console.error('[suggestions] could not publish a picture:', error);
    await discard();
    return {
      ok: false as const,
      reason:
        error instanceof WaitingImageError
          ? PICTURE_NOT_FOUND
          : 'Failed to save',
    };
  }

  let result: Awaited<ReturnType<ImageOwner['save']>>;
  try {
    result = await owner.save(target.itemId, found.images, images, context);
  } catch (error) {
    await discard();
    throw error;
  }
  if (!result.success) {
    await discard();
    return { ok: false as const, reason: result.message ?? 'Failed to save' };
  }
  return { ok: true as const, resultId: target.itemId, stored: images };
}

/**
 * The lines that apply. None has a "before" text, so an outdated card's live
 * value (described as the value before) can't pair with the wrong line.
 */
function changeLines(
  from: string[],
  to: string[],
  { single }: ImageOwner,
): SuggestionDescription['lines'] {
  const added = to.filter((url) => !from.includes(url));
  const removed = from.filter((url) => !to.includes(url));
  const keptBefore = from.filter((url) => to.includes(url));
  const keptAfter = to.filter((url) => from.includes(url));
  const line = (
    label: string,
    count: number | null = null,
  ): SuggestionDescription['lines'][number] => ({
    label,
    from: null,
    to: count == null ? null : String(count),
  });
  return [
    ...(added.length > 0 ? [line(APPROVAL.imagesAdded, added.length)] : []),
    ...(removed.length > 0
      ? [line(APPROVAL.imagesRemoved, removed.length)]
      : []),
    ...(keptBefore.some((url, index) => url !== keptAfter[index])
      ? [line(APPROVAL.imagesReordered)]
      : []),
    ...(!single && from.length > 0 && to.length > 0 && from[0] !== to[0]
      ? [line(APPROVAL.imagesMain)]
      : []),
  ];
}

async function describe(row: Suggestion): Promise<SuggestionDescription> {
  const owner = OWNERS[row.itemType];
  const found = await labelOf(row);
  const before = (row.oldValue ?? []) as string[];
  const wanted = (row.newValue ?? []) as string[];
  return {
    itemName: found?.name ?? APPROVAL.gone,
    pictureUrl: found?.images[0] ?? null,
    lines: changeLines(before, wanted, owner),
    pictures: { before, after: wanted, owned: found?.images ?? [] },
    warnings:
      owner.hiddenWithoutImage &&
      row.status === 'WAITING' &&
      wanted.length === 0
        ? [APPROVAL.noImage]
        : [],
  };
}

const shared: Omit<SuggestionHandler, 'action'> = {
  async readLive(target) {
    const found = await OWNERS[target.itemType]?.read(target.itemId);
    return found?.images;
  },
  async keys(target) {
    const found = await readOwner(target);
    return {
      lockKeys: [fieldLock(target)],
      scopeKeys: found!.scopeKeys,
    };
  },
  validate,
  apply,
  describe,
};

export const imageHandlers: SuggestionHandler[] = Object.values(OWNERS).map(
  ({ action }) => ({ ...shared, action }),
);
