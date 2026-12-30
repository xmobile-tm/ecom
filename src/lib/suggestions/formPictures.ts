/**
 * The pictures of a Helper's admin form, for any thing that has them: what the
 * form drops, pastes, uploads and in which order. Uploads are kept only in the
 * private waiting area. Field names are those of the admin product form.
 */
import {
  applyImageOrder,
  fileToken,
  parseImageOrder,
} from '@/lib/productImageOrder';
import { readFile } from 'node:fs/promises';

import { deleteWaitingImage } from './waitingImageFiles';
import { saveWaitingImage } from './waitingImages';

/** A file of the form, in the temp directory until the request is answered. */
export type FormUpload = { field: string; path: string };

export type FormPictures = {
  dropped: string[];
  pasted: string[];
  order: string[] | null;
  uploads: { token: string; path: string }[];
};

const UPLOAD_FIELD = /^imageUrl(\d*)$/;

const list = (raw: string | undefined): string[] | null => {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) && value.every((v) => typeof v === 'string')
      ? value
      : null;
  } catch {
    return null;
  }
};

/**
 * `invalid` for lists that are not lists, `uncovered` for a file that is not
 * one picture per upload field: nothing is ever dropped silently.
 */
export function readFormPictures(
  fields: Record<string, string[]>,
  uploads: FormUpload[],
): FormPictures | 'invalid' | 'uncovered' {
  const names = new Set(uploads.map(({ field }) => field));
  if (
    names.size !== uploads.length ||
    uploads.some(({ field }) => !UPLOAD_FIELD.test(field))
  ) {
    return 'uncovered';
  }
  const dropped = list(fields.deleteImageUrls?.[0]);
  const pasted = list(fields.imageUrls?.[0]);
  if (!dropped || !pasted) return 'invalid';
  return {
    dropped,
    pasted,
    order: parseImageOrder(fields.imageOrder?.[0]),
    uploads: uploads.map(({ field, path }) => ({
      token: fileToken(Number(UPLOAD_FIELD.exec(field)![1])),
      path,
    })),
  };
}

/**
 * The list the form asks for, starting from `base`, as the direct save builds
 * it but with each picture once. `refs` stand for the uploads, in their order.
 */
export function arrangePictures(
  base: string[],
  { dropped, pasted, order, uploads }: FormPictures,
  refs: string[] = [],
): string[] {
  const kept = base.filter((url) => !dropped.includes(url));
  const images = [...new Set([...kept, ...pasted])].map((url) => ({
    token: url,
    path: url,
  }));
  refs.forEach((ref, index) =>
    images.push({ token: uploads[index].token, path: ref }),
  );
  return applyImageOrder(images, order);
}

/**
 * Checks and keeps the uploads, all or none. Throws `WaitingImageError`.
 * `discard` takes them away again when the request is refused after all.
 */
export async function keepUploads(
  ownerId: string,
  { uploads }: FormPictures,
): Promise<{ refs: string[]; discard: () => Promise<unknown> }> {
  const refs: string[] = [];
  const discard = () => Promise.all(refs.map(deleteWaitingImage));
  try {
    // eslint-disable-next-line no-restricted-syntax
    for (const { path } of uploads) {
      // One at a time: each takes much memory on a small VM.
      // eslint-disable-next-line no-await-in-loop
      refs.push(await saveWaitingImage(ownerId, await readFile(path)));
    }
  } catch (error) {
    await discard();
    throw error;
  }
  return { refs, discard };
}
