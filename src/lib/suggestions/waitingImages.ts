/**
 * Saving a Helper's picture into the waiting area and publishing it on
 * approval. Reading and cleaning up are in waitingImageFiles.ts, without sharp.
 */
import { storeCategoryImageBytes } from '@/lib/categoryImage';
import {
  imageExtension,
  ProductImageError,
  reencodeImage,
  withImageSlot,
  writeImageWithCopies,
} from '@/lib/productImages';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import sharp from 'sharp';

import {
  deleteWaitingImage,
  isWaitingRef,
  readWaitingImage,
  sweepWaitingImages,
  waitingImagePaths,
  waitingImagesDir,
} from './waitingImageFiles';

/** All waiting pictures and previews together. */
export const WAITING_IMAGES_MAX_BYTES = 500 * 1024 * 1024;
/** As large as the admin form takes. */
export const MAX_WAITING_IMAGE_INPUT_BYTES = 10 * 1024 * 1024;
const PREVIEW_WIDTH = 600;
const PREVIEW_QUALITY = 70;

export class WaitingImageError extends Error {
  constructor(
    readonly code: 'FULL' | 'INVALID',
    message: string,
  ) {
    super(message);
  }
}

async function folderBytes(dir: string): Promise<number> {
  const names = await fs.readdir(dir);
  const sizes = await Promise.all(
    names.map((name) =>
      fs.stat(path.join(dir, name)).then(
        (stats) => stats.size,
        () => 0,
      ),
    ),
  );
  return sizes.reduce((sum, size) => sum + size, 0);
}

/** One write at a time, so two saves cannot both fit into the last free room. */
let lastWrite: Promise<unknown> = Promise.resolve();

function oneAtATime<T>(run: () => Promise<T>): Promise<T> {
  const result = lastWrite.then(run);
  lastWrite = result.catch(() => undefined);
  return result;
}

/**
 * Checks and re-encodes an upload exactly as a product image and keeps it, with
 * a small preview for slow connections, until a suggestion is decided. Returns
 * the reference to put into the suggestion.
 */
export async function saveWaitingImage(
  ownerId: string,
  buffer: Buffer,
  { maxBytes = WAITING_IMAGES_MAX_BYTES }: { maxBytes?: number } = {},
): Promise<string> {
  if (buffer.length > MAX_WAITING_IMAGE_INPUT_BYTES) {
    throw new WaitingImageError('INVALID', 'The image is larger than 10 MB');
  }
  const { output, format, preview } = await withImageSlot(async () => {
    try {
      const encoded = await reencodeImage(buffer);
      return {
        ...encoded,
        preview: await sharp(encoded.output)
          .resize({ width: PREVIEW_WIDTH, withoutEnlargement: true })
          .webp({ quality: PREVIEW_QUALITY })
          .toBuffer(),
      };
    } catch (error) {
      if (!(error instanceof ProductImageError)) throw error;
      throw new WaitingImageError('INVALID', error.message);
    }
  });

  const ref = `waiting:${ownerId}_${randomUUID()}.${imageExtension(format)}`;
  if (!isWaitingRef(ref)) throw new Error('Not a user id');
  const paths = waitingImagePaths(ref)!;
  const dir = waitingImagesDir();

  return oneAtATime(async () => {
    await fs.mkdir(dir, { recursive: true });
    const room = maxBytes - output.length - preview.length;
    if ((await folderBytes(dir)) > room) {
      await sweepWaitingImages();
      if ((await folderBytes(dir)) > room) {
        throw new WaitingImageError(
          'FULL',
          'The area for pictures waiting for approval is full',
        );
      }
    }
    try {
      await fs.writeFile(paths.original, new Uint8Array(output), {
        flag: 'wx',
      });
      await fs.writeFile(paths.preview, new Uint8Array(preview), {
        flag: 'wx',
      });
    } catch (error) {
      await deleteWaitingImage(ref);
      throw error;
    }
    return ref;
  });
}

async function waitingBytes(ref: string): Promise<Buffer> {
  const found = await readWaitingImage(ref);
  if (!found) {
    throw new WaitingImageError('INVALID', 'The picture is no longer there');
  }
  return found.buffer;
}

/**
 * Puts an approved picture among the product images, byte for byte (it was
 * re-encoded when saved), with its compressed copies. Returns the stored path.
 * The waiting file stays until the sweep.
 */
export async function publishWaitingProductImage(ref: string): Promise<string> {
  const dir = process.env.PRODUCT_IMAGES_DIR;
  if (!dir) throw new Error('PRODUCT_IMAGES_DIR is not set');
  return withImageSlot(async () => {
    const bytes = await waitingBytes(ref);
    await fs.mkdir(dir, { recursive: true });
    const storedPath = path.join(
      dir,
      `helper-${randomUUID()}${path.extname(ref)}`,
    );
    await writeImageWithCopies(storedPath, bytes);
    return storedPath;
  });
}

/** The same for a category image, stored the way category images are. */
export async function publishWaitingCategoryImage(
  ref: string,
): Promise<string> {
  return withImageSlot(async () =>
    storeCategoryImageBytes(await waitingBytes(ref)),
  );
}
