import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(
  __dirname,
  '../../../scripts/compress-storefront-images.mjs',
);

function noisyRgb(width: number, height: number) {
  const data = Buffer.alloc(width * height * 3);
  let state = 42;
  for (let i = 0; i < data.length; i += 1) {
    state = (state * 1664525 + 1013904223) % 4294967296;
    // eslint-disable-next-line no-bitwise
    data[i] = (state >>> 24) & 0xff;
  }
  return sharp(data, { raw: { width, height, channels: 3 } });
}

describe('compress-storefront-images script', () => {
  let root: string;
  let productDir: string;
  let compressedDir: string;
  let bannerDir: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'storefront-images-'));
    productDir = path.join(root, 'products');
    compressedDir = path.join(root, 'compressed');
    bannerDir = path.join(root, 'banners');
    fs.mkdirSync(productDir, { recursive: true });
    fs.mkdirSync(path.join(compressedDir, 'bad'), { recursive: true });
    fs.mkdirSync(bannerDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function runScript(
    args: string[] = [],
    envOverrides: Record<string, string | undefined> = {},
  ) {
    return execFileSync(process.execPath, [SCRIPT, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PRODUCT_IMAGES_DIR: productDir,
        COMPRESSED_PRODUCT_IMAGES_DIR: compressedDir,
        BANNER_IMAGES_DIR: bannerDir,
        ...envOverrides,
      },
    });
  }

  it('writes nothing on a dry run, applies on --apply, skips on a second --apply, and ignores text files', async () => {
    const productPng = await noisyRgb(800, 600).png().toBuffer();
    const oldBadJpeg = await noisyRgb(600, 450)
      .jpeg({ quality: 90 })
      .toBuffer();
    const bannerPng = await noisyRgb(1600, 800).png().toBuffer();

    const productPath = path.join(productDir, 'phone.png');
    const badPath = path.join(compressedDir, 'bad', 'phone.png');
    const bannerPath = path.join(bannerDir, 'hero.png');
    const mobileBannerPath = path.join(bannerDir, 'hero-mobile.webp');

    fs.writeFileSync(productPath, new Uint8Array(productPng));
    fs.writeFileSync(badPath, new Uint8Array(oldBadJpeg));
    fs.writeFileSync(bannerPath, new Uint8Array(bannerPng));
    fs.writeFileSync(path.join(productDir, 'notes.txt'), 'not an image');
    fs.writeFileSync(path.join(bannerDir, 'readme.txt'), 'not an image');

    // Dry run: writes nothing.
    const dryOutput = runScript();
    expect(dryOutput).toContain('Dry run');
    expect(fs.readFileSync(badPath).equals(oldBadJpeg)).toBe(true);
    expect(fs.existsSync(mobileBannerPath)).toBe(false);

    // First --apply: converts product bad copy to WebP and writes mobile banner.
    const applyOutput = runScript(['--apply']);
    expect(applyOutput).toContain('Products: 1 of 1 images');
    expect(applyOutput).toContain('Banners: 1 of 1 images');

    // Originals are byte-identical.
    expect(fs.readFileSync(productPath).equals(productPng)).toBe(true);
    expect(fs.readFileSync(bannerPath).equals(bannerPng)).toBe(true);

    const newBad = fs.readFileSync(badPath);
    const badMeta = await sharp(newBad).metadata();
    expect(badMeta.format).toBe('webp');
    expect(badMeta.width).toBe(600);

    expect(fs.existsSync(mobileBannerPath)).toBe(true);
    const mobileBanner = fs.readFileSync(mobileBannerPath);
    const bannerMeta = await sharp(mobileBanner).metadata();
    expect(bannerMeta.format).toBe('webp');
    expect(bannerMeta.width).toBe(1080);

    // Text files were skipped without creating outputs.
    expect(fs.existsSync(path.join(compressedDir, 'bad', 'notes.txt'))).toBe(
      false,
    );
    expect(fs.existsSync(path.join(bannerDir, 'readme-mobile.webp'))).toBe(
      false,
    );

    // Second --apply: changes nothing.
    const secondOutput = runScript(['--apply']);
    expect(secondOutput).toContain('Products: 0 of 1 images');
    expect(secondOutput).toContain('Banners: 0 of 1 images');
    expect(fs.readFileSync(badPath).equals(newBad)).toBe(true);
    expect(fs.readFileSync(mobileBannerPath).equals(mobileBanner)).toBe(true);
    expect(fs.existsSync(path.join(bannerDir, 'hero-mobile-mobile.webp'))).toBe(
      false,
    );
  });

  it('shrinks an oversized existing WebP bad copy to 600px and skips it on the second run', async () => {
    const bigWebp = await noisyRgb(1024, 1024).webp({ quality: 90 }).toBuffer();
    const productPath = path.join(productDir, 'wide.webp');
    const badPath = path.join(compressedDir, 'bad', 'wide.webp');

    fs.writeFileSync(productPath, new Uint8Array(bigWebp));
    fs.writeFileSync(badPath, new Uint8Array(bigWebp));

    const firstOutput = runScript(['--apply']);
    expect(firstOutput).toContain('Products: 1 of 1 images');

    const shrunk = fs.readFileSync(badPath);
    const meta = await sharp(shrunk).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(600);
    expect(shrunk.length).toBeLessThan(bigWebp.length);
    expect(fs.readFileSync(productPath).equals(bigWebp)).toBe(true);

    const secondOutput = runScript(['--apply']);
    expect(secondOutput).toContain('Products: 0 of 1 images');
    expect(fs.readFileSync(badPath).equals(shrunk)).toBe(true);
  });

  it('exits 1 naming missing or unset directories', () => {
    let caught: { status?: number; stderr?: string } | null = null;
    try {
      runScript([], {
        BANNER_IMAGES_DIR: path.join(root, 'does-not-exist'),
      });
    } catch (error) {
      caught = error as { status?: number; stderr?: string };
    }
    expect(caught?.status).toBe(1);
    expect(caught?.stderr).toContain('BANNER_IMAGES_DIR');
  });
});
