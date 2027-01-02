import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { fileURLToPath } from 'url';

export const IMG_COMPRESSION_MIN_QUALITY = 20; // %
export const IMG_COMPRESSION_MAX_QUALITY = 90; // %
const THUMBNAIL_WEBP_QUALITY = 75;
export const IMG_COMPRESSION_OPTIONS = {
  bad: {
    width: 600, // px
    size: 50 * 1024, // KB
  },
  good: {
    size: 150 * 1024, // KB
    width: 0, // no change in width
  },
};

const dirname = path.dirname(fileURLToPath(import.meta.url));

const productionImgsPath = '/home/ubuntu/images';
const localImgsPath = `${dirname}/../../src/db/images`;

const compressedImgsPath = fs.existsSync(productionImgsPath)
  ? `${productionImgsPath}/compressed/products/`
  : `${localImgsPath}/compressed/products/`;
const productImgsPath = fs.existsSync(productionImgsPath)
  ? `${productionImgsPath}/products/`
  : `${localImgsPath}/products/`;

if (!fs.existsSync(compressedImgsPath)) {
  fs.mkdirSync(`${compressedImgsPath}bad/`, { recursive: true });
  fs.mkdirSync(`${compressedImgsPath}good/`, { recursive: true });
}

const encodeThumbnail = async (img) => {
  const targetWidth = IMG_COMPRESSION_OPTIONS.bad.width;
  const targetSize = IMG_COMPRESSION_OPTIONS.bad.size;
  const { width, height, orientation } = await sharp(img).metadata();
  const rotated = (orientation ?? 1) >= 5;
  const displayedWidth = rotated ? height : width;

  const pixels = await sharp(img)
    .rotate()
    .resize({ width: targetWidth, withoutEnlargement: true })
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

  let quality = THUMBNAIL_WEBP_QUALITY;
  let output = await encode(quality);
  while (output.length > targetSize && quality > IMG_COMPRESSION_MIN_QUALITY) {
    quality = Math.max(IMG_COMPRESSION_MIN_QUALITY, quality - 10);
    output = await encode(quality);
  }

  if (
    displayedWidth != null &&
    displayedWidth <= targetWidth &&
    (orientation ?? 1) === 1 &&
    img.length <= output.length
  ) {
    return img;
  }
  return output;
};

const createCompressedImg = async (imgName, type) => {
  const imgUrl = path.join(productImgsPath, imgName);

  if (fs.existsSync(imgUrl)) {
    const img = fs.readFileSync(imgUrl);
    const targetUrl = `${compressedImgsPath}${type}/${imgName}`;

    if (type === 'bad') {
      const compressedImg = await encodeThumbnail(img);
      fs.writeFileSync(targetUrl, new Uint8Array(compressedImg));
      return;
    }

    let compressedImg = img;
    const targetSize = IMG_COMPRESSION_OPTIONS.good.size;
    let quality = IMG_COMPRESSION_MAX_QUALITY;

    while (
      compressedImg.length > targetSize &&
      quality > IMG_COMPRESSION_MIN_QUALITY
    ) {
      compressedImg = await sharp(img)
        // JPEG has no alpha; without this, transparent pixels turn black.
        .flatten({ background: '#ffffff' })
        .jpeg({ quality, progressive: true })
        .toBuffer();
      quality -= 10;
    }
    fs.writeFileSync(targetUrl, new Uint8Array(compressedImg));
  } else console.error('Incorrect url!: ', imgUrl);
};

if (fs.existsSync(productImgsPath)) {
  const imgNames = fs.readdirSync(productImgsPath);

  imgNames.forEach(async (imgName) => {
    await createCompressedImg(imgName, 'bad');
    await createCompressedImg(imgName, 'good');
  });
} else {
  console.error(productImgsPath, ' not found');
}
