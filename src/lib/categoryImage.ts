import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import sharp from 'sharp';

import dbClient from '@/lib/dbClient';
import {
  MAX_IMAGE_INPUT_PIXELS,
  MIN_STORED_IMAGE_SIDE,
  sniffImageFormat,
} from '@/lib/productImages';
import { getBasename, isRemoteImageUrl } from '@/pages/lib/mediaUrls';

// The widest category image on the storefront is the 354px category card; this covers it at 2x.
export const CATEGORY_IMAGE_MAX_WIDTH = 720;
const CATEGORY_WEBP_QUALITY = 80;

/**
 * Writes the upload at `sourcePath` as a WebP no wider than
 * CATEGORY_IMAGE_MAX_WIDTH, removes the source and returns the new path. An
 * upload that would not get smaller is kept as-is and its own path returned.
 */
export async function writeCategoryWebp(sourcePath: string): Promise<string> {
  const input = await fs.readFile(sourcePath);
  const output = await sharp(input)
    .rotate()
    .resize({ width: CATEGORY_IMAGE_MAX_WIDTH, withoutEnlargement: true })
    .webp({ quality: CATEGORY_WEBP_QUALITY })
    .toBuffer();
  if (output.length >= input.length) return sourcePath;

  const { dir, name } = path.parse(sourcePath);
  const targetPath = path.join(dir, `${name}.webp`);
  await fs.writeFile(targetPath, new Uint8Array(output));
  if (targetPath !== sourcePath) await fs.unlink(sourcePath);
  return targetPath;
}

export class CategoryImageError extends Error {}

/**
 * Stores image bytes handed over by an AI app (see `set_category_image`) as a
 * category image: checked from its first bytes and its header before sharp
 * decodes it, then written as a fresh WebP, so nothing but pixels is kept.
 * Returns the stored path, which is what `Category.imgUrl` holds.
 */
export async function storeCategoryImageBytes(input: Buffer): Promise<string> {
  const dir = process.env.CATEGORY_IMAGES_DIR;
  if (!dir) throw new Error('CATEGORY_IMAGES_DIR is not set');
  if (sniffImageFormat(input) == null) {
    throw new CategoryImageError('This file is not a JPEG, PNG or WebP image.');
  }
  let width: number | undefined;
  let height: number | undefined;
  try {
    ({ width, height } = await sharp(input).metadata());
  } catch {
    throw new CategoryImageError('This image could not be read.');
  }
  if (width == null || height == null) {
    throw new CategoryImageError('This image could not be read.');
  }
  if (width * height > MAX_IMAGE_INPUT_PIXELS) {
    throw new CategoryImageError(
      `The image is larger than ${MAX_IMAGE_INPUT_PIXELS / 1_000_000} megapixels; send a smaller one.`,
    );
  }
  if (Math.min(width, height) < MIN_STORED_IMAGE_SIDE) {
    throw new CategoryImageError(
      `The image is smaller than ${MIN_STORED_IMAGE_SIDE}px on a side; send a larger one.`,
    );
  }
  let output: Buffer;
  try {
    output = await sharp(input, { limitInputPixels: MAX_IMAGE_INPUT_PIXELS })
      .rotate()
      .resize({ width: CATEGORY_IMAGE_MAX_WIDTH, withoutEnlargement: true })
      .webp({ quality: CATEGORY_WEBP_QUALITY })
      .toBuffer();
  } catch {
    throw new CategoryImageError('This image could not be read.');
  }
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, `${randomUUID()}.webp`);
  await fs.writeFile(target, new Uint8Array(output), { flag: 'wx' });
  return target;
}

export type RemovedCategoryImage = 'deleted' | 'in use' | 'external' | 'failed';

/**
 * Deletes a category image's file once no category lists it any more, a
 * soft-deleted one included, since that can be restored. Call it after the
 * category is saved without the image. /media serves category images by base
 * name alone, so a category whose image has the same base name counts as a
 * user, and only a file inside CATEGORY_IMAGES_DIR is ever deleted.
 */
export async function deleteUnusedCategoryImage(
  stored: string,
): Promise<RemovedCategoryImage> {
  if (isRemoteImageUrl(stored)) return 'external';
  const name = getBasename(stored);
  if (name === '') return 'failed';
  try {
    const candidates = await dbClient.category.findMany({
      where: { imgUrl: { endsWith: name } },
      select: { imgUrl: true },
    });
    const sameName = candidates.some(
      (row) => row.imgUrl != null && getBasename(row.imgUrl) === name,
    );
    if (sameName) return 'in use';
    const dir = process.env.CATEGORY_IMAGES_DIR;
    if (!dir) return 'failed';
    const file = path.join(dir, name);
    if (path.dirname(path.resolve(file)) !== path.resolve(dir)) return 'failed';
    await fs.rm(file, { force: true });
    return 'deleted';
  } catch (error) {
    console.error('[categoryImage] could not delete a removed image', error);
    return 'failed';
  }
}
