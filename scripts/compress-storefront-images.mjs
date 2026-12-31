// Converts existing product 'bad' thumbnails to WebP and writes 1080px mobile
// WebP copies of existing banners. Originals are never modified or deleted.
//
//   node scripts/compress-storefront-images.mjs           dry run
//   node scripts/compress-storefront-images.mjs --apply   write files
//
// Reads PRODUCT_IMAGES_DIR, COMPRESSED_PRODUCT_IMAGES_DIR, BANNER_IMAGES_DIR.
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

// Keep in sync with src/lib/productImages.ts and src/pages/lib/constants.ts.
const PRODUCT_BAD_WIDTH = 600;
const PRODUCT_BAD_TARGET_SIZE = 50 * 1024;
const PRODUCT_WEBP_QUALITY = 75;
const PRODUCT_MIN_QUALITY = 20;

const BANNER_MOBILE_SUFFIX = '-mobile.webp';
const BANNER_MOBILE_WIDTH = 1080;
const BANNER_MOBILE_WEBP_QUALITY = 75;

const apply = process.argv.slice(2).includes('--apply');

const requiredDirs = [
  'PRODUCT_IMAGES_DIR',
  'COMPRESSED_PRODUCT_IMAGES_DIR',
  'BANNER_IMAGES_DIR',
];
const missingDirs = requiredDirs.filter(
  (key) => !process.env[key] || !fs.existsSync(process.env[key]),
);
if (missingDirs.length > 0) {
  missingDirs.forEach((key) => {
    const dir = process.env[key];
    console.error(
      dir ? `${key} directory not found: ${dir}` : `${key} is not set`,
    );
  });
  process.exit(1);
}

const productDir = process.env.PRODUCT_IMAGES_DIR;
const compressedBadDir = path.join(
  process.env.COMPRESSED_PRODUCT_IMAGES_DIR,
  'bad',
);
const bannerDir = process.env.BANNER_IMAGES_DIR;

const kb = (bytes) => `${Math.round(bytes / 1024)} KB`;

async function isDoneThumbnail(buffer) {
  const meta = await sharp(buffer)
    .metadata()
    .catch(() => null);
  if (meta == null || meta.format !== 'webp') return false;
  const rotated = (meta.orientation ?? 1) >= 5;
  const displayedWidth = rotated ? meta.height : meta.width;
  return displayedWidth != null && displayedWidth <= PRODUCT_BAD_WIDTH;
}

function writeAtomic(targetPath, data) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  // Rename into place so nginx never serves a half-written file.
  const tmp = `${targetPath}.tmp`;
  fs.writeFileSync(tmp, new Uint8Array(data));
  fs.chmodSync(tmp, 0o644);
  fs.renameSync(tmp, targetPath);
}

async function encodeProductThumbnail(img) {
  const { width, height, orientation } = await sharp(img).metadata();
  const rotated = (orientation ?? 1) >= 5;
  const displayedWidth = rotated ? height : width;

  const pixels = await sharp(img)
    .rotate()
    .resize({ width: PRODUCT_BAD_WIDTH, withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const encode = (quality) =>
    sharp(pixels.data, {
      raw: {
        width: pixels.info.width,
        height: pixels.info.height,
        channels: pixels.info.channels,
      },
    })
      .webp({ quality })
      .toBuffer();

  let quality = PRODUCT_WEBP_QUALITY;
  let output = await encode(quality);
  while (
    output.length > PRODUCT_BAD_TARGET_SIZE &&
    quality > PRODUCT_MIN_QUALITY
  ) {
    quality = Math.max(PRODUCT_MIN_QUALITY, quality - 10);
    output = await encode(quality);
  }

  if (
    displayedWidth != null &&
    displayedWidth <= PRODUCT_BAD_WIDTH &&
    (orientation ?? 1) === 1 &&
    img.length <= output.length
  ) {
    return img;
  }
  return output;
}

function listFiles(dir) {
  return fs
    .readdirSync(dir)
    .filter(
      (name) =>
        !name.endsWith('.tmp') && fs.statSync(path.join(dir, name)).isFile(),
    )
    .sort();
}

async function processProducts() {
  const totals = { files: 0, changed: 0, before: 0, after: 0 };
  const names = listFiles(productDir);

  // Sequential on purpose: the VM has 4 GB and serves live traffic meanwhile.
  // eslint-disable-next-line no-restricted-syntax
  for (const name of names) {
    const sourcePath = path.join(productDir, name);
    const original = fs.readFileSync(sourcePath);

    const meta = await sharp(original)
      .metadata()
      .catch(() => null);
    if (meta == null) {
      console.log(`skip product ${name}: not an image`);
    } else {
      const targetPath = path.join(compressedBadDir, name);
      const existing = fs.existsSync(targetPath)
        ? fs.readFileSync(targetPath)
        : null;
      const baseline = existing?.length ?? original.length;

      if (existing != null && (await isDoneThumbnail(existing))) {
        totals.files += 1;
        totals.before += baseline;
        totals.after += baseline;
      } else {
        let output = null;
        try {
          output = await encodeProductThumbnail(original);
        } catch (error) {
          console.log(`skip product ${name}: ${error.message}`);
        }

        if (output != null) {
          totals.files += 1;
          totals.before += baseline;

          if (existing != null && output.length >= existing.length) {
            totals.after += baseline;
          } else {
            totals.changed += 1;
            totals.after += output.length;
            console.log(
              `product ${name}: ${kb(baseline)} -> ${kb(output.length)}`,
            );
            if (apply) writeAtomic(targetPath, output);
          }
        }
      }
    }
  }

  console.log(
    `Products: ${totals.changed} of ${totals.files} images, ${kb(
      totals.before,
    )} -> ${kb(totals.after)}`,
  );
}

async function processBanners() {
  const totals = { files: 0, changed: 0, before: 0, after: 0 };
  const names = listFiles(bannerDir).filter(
    (name) => !name.endsWith(BANNER_MOBILE_SUFFIX),
  );

  // Sequential on purpose: the VM has 4 GB and serves live traffic meanwhile.
  // eslint-disable-next-line no-restricted-syntax
  for (const name of names) {
    const sourcePath = path.join(bannerDir, name);
    const input = fs.readFileSync(sourcePath);

    const meta = await sharp(input)
      .metadata()
      .catch(() => null);
    if (meta == null) {
      console.log(`skip banner ${name}: not an image`);
    } else {
      const targetName = `${path.parse(name).name}${BANNER_MOBILE_SUFFIX}`;
      const targetPath = path.join(bannerDir, targetName);

      if (fs.existsSync(targetPath)) {
        totals.files += 1;
        totals.before += input.length;
        totals.after += input.length;
      } else {
        let output = null;
        try {
          output = await sharp(input)
            .rotate()
            .resize({ width: BANNER_MOBILE_WIDTH, withoutEnlargement: true })
            .webp({ quality: BANNER_MOBILE_WEBP_QUALITY })
            .toBuffer();
        } catch (error) {
          console.log(`skip banner ${name}: ${error.message}`);
        }

        if (output != null) {
          totals.files += 1;
          totals.before += input.length;

          if (output.length >= input.length) {
            totals.after += input.length;
          } else {
            totals.changed += 1;
            totals.after += output.length;
            console.log(
              `banner ${name} -> ${targetName}: ${kb(input.length)} -> ${kb(
                output.length,
              )}`,
            );
            if (apply) writeAtomic(targetPath, output);
          }
        }
      }
    }
  }

  console.log(
    `Banners: ${totals.changed} of ${totals.files} images, ${kb(
      totals.before,
    )} -> ${kb(totals.after)}`,
  );
}

await processProducts();
await processBanners();

if (!apply) {
  console.log('Dry run. Re-run with --apply to write the files.');
}
