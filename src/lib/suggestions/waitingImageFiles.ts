/**
 * Pictures of Helper suggestions wait in a private folder until approved: never
 * under public/ or an image directory, so /media cannot serve them. A
 * suggestion's payload names one as `waiting:<ownerUserId>_<uuid>.<ext>`.
 * Kept light (no sharp): the batch runner imports it for the sweep. Saving and
 * publishing are in waitingImages.ts.
 */
import dbClient from '@/lib/dbClient';
import { promises as fs } from 'fs';
import path from 'path';

const PREFIX = 'waiting:';
const STEM =
  '([A-Za-z0-9-]{1,64})_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
// Whole-string matches without dots or slashes in the stem: no path traversal.
const REF = new RegExp(`^${PREFIX}${STEM}\\.(jpg|png|webp)$`);
const FILE = new RegExp(`^${STEM}(\\.preview\\.webp|\\.jpg|\\.png|\\.webp)$`);

const CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/** How long an outdated or failed card nobody dismissed keeps its pictures. */
const CLOSED_CARD_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
/** A picture is uploaded before the suggestion naming it is stored. */
const DEFAULT_GRACE_MS = 60 * 60 * 1000;

export const waitingImagesDir = (): string =>
  path.resolve(
    process.cwd(),
    process.env.WAITING_IMAGES_DIR || 'waiting-images',
  );

export const isWaitingRef = (value: unknown): value is string =>
  typeof value === 'string' && REF.test(value);

export const waitingRefOwner = (ref: string): string | null =>
  REF.exec(ref)?.[1] ?? null;

/** Every waiting picture named anywhere in a payload, each once. */
export function findWaitingRefs(value: unknown): string[] {
  const found = new Set<string>();
  const walk = (part: unknown) => {
    if (isWaitingRef(part)) found.add(part);
    else if (part !== null && typeof part === 'object') {
      Object.values(part).forEach(walk);
    }
  };
  walk(value);
  return [...found];
}

/** Where the picture and its small preview are; null for anything but a ref. */
export function waitingImagePaths(
  ref: string,
): { original: string; preview: string } | null {
  if (!isWaitingRef(ref)) return null;
  const name = ref.slice(PREFIX.length);
  const dir = waitingImagesDir();
  return {
    original: path.join(dir, name),
    preview: path.join(dir, `${path.parse(name).name}.preview.webp`),
  };
}

const readIfThere = (file: string): Promise<Buffer | null> =>
  fs.readFile(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });

/** `preview` asks for the small copy; the picture itself if that is missing. */
export async function readWaitingImage(
  ref: string,
  { preview = false }: { preview?: boolean } = {},
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const paths = waitingImagePaths(ref);
  if (!paths) return null;
  if (preview) {
    const buffer = await readIfThere(paths.preview);
    if (buffer) return { buffer, contentType: 'image/webp' };
  }
  const buffer = await readIfThere(paths.original);
  if (!buffer) return null;
  return { buffer, contentType: CONTENT_TYPES[path.extname(paths.original)] };
}

export async function waitingImageExists(ref: string): Promise<boolean> {
  const paths = waitingImagePaths(ref);
  if (!paths) return false;
  return fs.stat(paths.original).then(
    (stats) => stats.isFile(),
    () => false,
  );
}

export async function deleteWaitingImage(ref: string): Promise<void> {
  const paths = waitingImagePaths(ref);
  if (!paths) return;
  await fs.rm(paths.original, { force: true });
  await fs.rm(paths.preview, { force: true });
}

const stemOf = (file: string): string => file.slice(0, file.indexOf('.'));

/** The stems of the pictures some suggestion still needs. */
async function stemsInUse(now: Date): Promise<Set<string>> {
  const rows = await dbClient.suggestion.findMany({
    where: {
      OR: [
        { status: { in: ['WAITING', 'APPLYING'] } },
        {
          status: { in: ['OUTDATED', 'FAILED'] },
          dismissedAt: null,
          decidedAt: { gt: new Date(now.getTime() - CLOSED_CARD_KEEP_MS) },
        },
      ],
    },
    select: { newValue: true },
  });
  return new Set(
    findWaitingRefs(rows.map((row) => row.newValue)).map((ref) =>
      stemOf(ref.slice(PREFIX.length)),
    ),
  );
}

/**
 * Deletes the pictures no suggestion needs any more (rejected, withdrawn,
 * replaced, approved, expired, dismissed or never used), once older than
 * `graceMs`. Files not named like ours are left alone. Returns how many
 * pictures went, a picture and its preview counting as one.
 */
export async function sweepWaitingImages({
  now = new Date(),
  graceMs = DEFAULT_GRACE_MS,
}: { now?: Date; graceMs?: number } = {}): Promise<number> {
  const dir = waitingImagesDir();
  const names = await fs.readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [] as string[];
    throw error;
  });
  const pictures = new Map<string, { files: string[]; newest: number }>();
  await Promise.all(
    names
      .filter((name) => FILE.test(name))
      .map(async (name) => {
        const file = path.join(dir, name);
        // Gone since the listing: nothing to do.
        const stats = await fs.stat(file).catch(() => null);
        if (!stats?.isFile()) return;
        const stem = stemOf(name);
        const picture = pictures.get(stem) ?? { files: [], newest: 0 };
        picture.files.push(file);
        picture.newest = Math.max(picture.newest, stats.mtimeMs);
        pictures.set(stem, picture);
      }),
  );
  const old = [...pictures].filter(
    ([, { newest }]) => now.getTime() - newest > graceMs,
  );
  if (old.length === 0) return 0;

  const inUse = await stemsInUse(now);
  const unused = old.filter(([stem]) => !inUse.has(stem));
  await Promise.all(
    unused.flatMap(([, { files }]) =>
      files.map((file) => fs.rm(file, { force: true })),
    ),
  );
  return unused.length;
}
