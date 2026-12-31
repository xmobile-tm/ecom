import fs from 'node:fs/promises';
import os from 'node:os';

import dbClient from '@/lib/dbClient';
import {
  deleteProductImageFiles,
  ProductImageError,
  storeProductImage,
} from '@/lib/productImages';
import { MAX_IMAGES, parseSecondHandInput } from '@/lib/secondHand/fields';
import type { SecondHandInput } from '@/lib/secondHand/types';
import { getBasename } from '@/pages/lib/mediaUrls';
import multiparty from 'multiparty';
import type { NextApiRequest } from 'next';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 60 * 1024 * 1024;

type MultipartFile = {
  path: string;
  size: number;
};

type ParsedMultipart = {
  fields: Record<string, string[] | undefined>;
  files: Record<string, MultipartFile[] | undefined>;
};

type OrderSlot =
  | { kind: 'existing'; storedPath: string }
  | { kind: 'upload'; index: number };

export type ListingFormOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; message: string };

function safeDeleteStored(storedPath: string) {
  try {
    deleteProductImageFiles(storedPath);
  } catch (error) {
    console.error('src/lib/secondHand/listingForm.ts', storedPath, error);
  }
}

function parseMultipart(req: NextApiRequest): Promise<ParsedMultipart> {
  const form = new multiparty.Form({
    uploadDir: os.tmpdir(),
    maxFilesSize: MAX_TOTAL_BYTES,
  });
  return new Promise((resolve, reject) => {
    form.parse(req, (err, fields, files) => {
      if (err) {
        reject(err);
        return;
      }
      resolve({
        fields: (fields ?? {}) as Record<string, string[] | undefined>,
        files: (files ?? {}) as Record<string, MultipartFile[] | undefined>,
      });
    });
  });
}

function resolvePhotoPlan(
  rawOrder: string | undefined,
  existingImgUrls: string[],
  uploadCount: number,
): OrderSlot[] | null {
  if (typeof rawOrder !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawOrder);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  if (parsed.length < 1 || parsed.length > MAX_IMAGES) return null;
  if (!parsed.every((item): item is string => typeof item === 'string')) {
    return null;
  }
  if (new Set(parsed).size !== parsed.length) return null;

  const existingByBasename = new Map<string, string>();
  existingImgUrls.forEach((storedPath) => {
    existingByBasename.set(getBasename(storedPath), storedPath);
  });

  const usedUploads = new Set<number>();
  const plan: OrderSlot[] = [];

  for (let i = 0; i < parsed.length; i += 1) {
    const entry = parsed[i];
    const match = /^file:(\d+)$/.exec(entry);
    if (match) {
      const idx = Number(match[1]);
      if (
        String(idx) !== match[1] ||
        idx < 0 ||
        idx >= uploadCount ||
        usedUploads.has(idx)
      ) {
        return null;
      }
      usedUploads.add(idx);
      plan.push({ kind: 'upload', index: idx });
    } else {
      const storedPath = existingByBasename.get(entry);
      if (!storedPath) return null;
      plan.push({ kind: 'existing', storedPath });
    }
  }

  if (usedUploads.size !== uploadCount) return null;
  return plan;
}

export async function withParsedListingForm<T>(
  req: NextApiRequest,
  existingImgUrls: string[],
  onValid: (parsed: {
    input: SecondHandInput;
    imgUrls: string[];
    newlyStored: string[];
  }) => Promise<ListingFormOutcome<T>>,
): Promise<ListingFormOutcome<T>> {
  let multipart: ParsedMultipart;
  try {
    multipart = await parseMultipart(req);
  } catch (error) {
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode === 413) {
      return { ok: false, status: 400, message: 'secondHandErrPhotos' };
    }
    if (statusCode != null && statusCode >= 400 && statusCode < 500) {
      return { ok: false, status: 400, message: 'secondHandErrFields' };
    }
    throw error;
  }

  const allTempFiles = Object.values(multipart.files)
    .flatMap((list) => list ?? [])
    .map((file) => file.path);

  const newlyStored: string[] = [];
  let committed = false;

  try {
    const fileFieldNames = Object.keys(multipart.files);
    if (fileFieldNames.some((name) => name !== 'images')) {
      return { ok: false, status: 400, message: 'secondHandErrPhotos' };
    }

    const uploads = multipart.files.images ?? [];
    if (uploads.length > MAX_IMAGES) {
      return { ok: false, status: 400, message: 'secondHandErrPhotos' };
    }

    let totalBytes = 0;
    for (let i = 0; i < uploads.length; i += 1) {
      const file = uploads[i];
      if (file.size > MAX_FILE_BYTES) {
        return { ok: false, status: 400, message: 'secondHandErrPhotos' };
      }
      totalBytes += file.size;
      if (totalBytes > MAX_TOTAL_BYTES) {
        return { ok: false, status: 400, message: 'secondHandErrPhotos' };
      }
    }

    const rawDataStr = multipart.fields.data?.[0];
    if (typeof rawDataStr !== 'string') {
      return { ok: false, status: 400, message: 'secondHandErrFields' };
    }
    let rawData: unknown;
    try {
      rawData = JSON.parse(rawDataStr);
    } catch {
      return { ok: false, status: 400, message: 'secondHandErrFields' };
    }

    const parsedInput = parseSecondHandInput(rawData);
    if (parsedInput.ok === false) {
      return { ok: false, status: 400, message: parsedInput.message };
    }

    const plan = resolvePhotoPlan(
      multipart.fields.order?.[0],
      existingImgUrls,
      uploads.length,
    );
    if (!plan) {
      return { ok: false, status: 400, message: 'secondHandErrPhotos' };
    }

    if (parsedInput.data.brandId != null) {
      const brand = await dbClient.brand.findUnique({
        where: { id: parsedInput.data.brandId },
        select: { id: true },
      });
      if (!brand) {
        return { ok: false, status: 400, message: 'secondHandErrFields' };
      }
    }

    const storedByIndex = new Map<number, string>();
    // Sequential to stay within the 4 GB VM memory budget.
    for (let i = 0; i < uploads.length; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const buffer = await fs.readFile(uploads[i].path);
      if (buffer.length > MAX_FILE_BYTES) {
        return { ok: false, status: 400, message: 'secondHandErrPhotos' };
      }
      try {
        // eslint-disable-next-line no-await-in-loop
        const storedPath = await storeProductImage(buffer);
        newlyStored.push(storedPath);
        storedByIndex.set(i, storedPath);
      } catch (error) {
        if (error instanceof ProductImageError) {
          return { ok: false, status: 400, message: 'secondHandErrPhotos' };
        }
        throw error;
      }
    }

    const imgUrls = plan.map((slot) =>
      slot.kind === 'existing'
        ? slot.storedPath
        : storedByIndex.get(slot.index)!,
    );

    const outcome = await onValid({
      input: parsedInput.data,
      imgUrls,
      newlyStored: [...newlyStored],
    });
    if (outcome.ok === true) {
      committed = true;
    }
    return outcome;
  } finally {
    await Promise.all(
      allTempFiles.map((tempPath) =>
        fs.unlink(tempPath).catch(() => undefined),
      ),
    );
    if (!committed) {
      newlyStored.forEach(safeDeleteStored);
    }
  }
}
