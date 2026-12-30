import fs from 'fs';
import path from 'path';
import { NextApiRequest, NextApiResponse } from 'next';

const EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
};

// Next decodes `%2F` inside a segment, so a segment can hold `../../.env`. Only
// a file directly inside `dir` is ever served: anything else counts as missing.
function fileIn(
  dir: string | undefined,
  filename: string,
  ...subDirs: string[]
): string | null {
  if (!dir) return null;
  const base = path.resolve(process.cwd(), dir, ...subDirs);
  const resolved = path.resolve(base, filename);
  return path.dirname(resolved) === base ? resolved : null;
}

const isFile = (filePath: string): boolean =>
  fs.existsSync(filePath) && fs.statSync(filePath).isFile();

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).end();

  const segments = req.query.path as string[];
  // Only plain names are served from the image folders.
  if (segments.some((part) => part === '..' || /[\\/]/.test(part))) {
    return res.status(404).end();
  }
  let filePath: string | null = null;

  if (segments[0] === 'category' && segments.length === 2) {
    filePath = fileIn(process.env.CATEGORY_IMAGES_DIR, segments[1]);
  } else if (segments[0] === 'banner' && segments.length === 2) {
    filePath = fileIn(process.env.BANNER_IMAGES_DIR, segments[1]);
  } else if (segments[0] === 'product' && segments.length === 3) {
    const [, tier, filename] = segments;
    if (tier === 'original') {
      filePath = fileIn(process.env.PRODUCT_IMAGES_DIR, filename);
    } else if (tier === 'bad' || tier === 'good') {
      filePath = fileIn(
        process.env.COMPRESSED_PRODUCT_IMAGES_DIR,
        filename,
        tier,
      );
    }
  }

  if (!filePath || !isFile(filePath)) {
    return res.status(404).end();
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = EXT_TO_MIME[ext] ?? 'image/jpeg';

  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
  return res.status(200).send(fs.readFileSync(filePath));
}
