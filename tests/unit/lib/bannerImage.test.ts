import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { writeBannerMobileCopy, writeBannerWebp } from '@/lib/bannerImage';
import { BANNER_MOBILE_WIDTH, bannerMobilePath } from '@/lib/bannerMobilePath';
import { bannerCropSize } from '@/pages/lib/bannerCrop';

describe('bannerCropSize', () => {
  it('crops a tall upload to 1600x800', () => {
    expect(bannerCropSize(1600, 2840)).toEqual({ width: 1600, height: 800 });
  });

  it('crops a very wide upload by height', () => {
    expect(bannerCropSize(4000, 600)).toEqual({ width: 1200, height: 600 });
  });

  it('never enlarges a small upload', () => {
    expect(bannerCropSize(800, 600)).toEqual({ width: 800, height: 400 });
  });
});

describe('writeBannerWebp', () => {
  let dir: string;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banner-webp-'));
  });

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('writes a 2:1 WebP next to the source and keeps the source', async () => {
    const source = path.join(dir, 'upload');
    await sharp({
      create: {
        width: 1600,
        height: 2840,
        channels: 4,
        background: { r: 200, g: 30, b: 60, alpha: 0.5 },
      },
    })
      .png()
      .toFile(source);

    const target = await writeBannerWebp(source);

    expect(target).toBe(path.join(dir, 'upload-1600x800.webp'));
    expect(fs.existsSync(source)).toBe(true);
    const meta = await sharp(fs.readFileSync(target)).metadata();
    expect(meta).toMatchObject({
      format: 'webp',
      width: 1600,
      height: 800,
      hasAlpha: true,
    });
  });

  it('honours EXIF rotation when choosing the crop', async () => {
    const source = path.join(dir, 'rotated.jpg');
    await sharp({
      create: {
        width: 1000,
        height: 3000,
        channels: 3,
        background: { r: 0, g: 0, b: 0 },
      },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toFile(source);

    const target = await writeBannerWebp(source);

    const meta = await sharp(fs.readFileSync(target)).metadata();
    expect(meta).toMatchObject({ width: 1600, height: 800 });
  });

  it('stores an already-cropped WebP without re-encoding it', async () => {
    const source = path.join(dir, 'cropped');
    await sharp({
      create: {
        width: 1600,
        height: 800,
        channels: 3,
        background: { r: 10, g: 20, b: 30 },
      },
    })
      .webp({ quality: 92 })
      .toFile(source);

    const target = await writeBannerWebp(source);

    expect(target).toBe(path.join(dir, 'cropped-1600x800.webp'));
    expect(fs.readFileSync(target).equals(fs.readFileSync(source))).toBe(true);
  });

  it('rejects a file that is not an image', async () => {
    const source = path.join(dir, 'not-an-image');
    fs.writeFileSync(source, 'hello');

    await expect(writeBannerWebp(source)).rejects.toThrow();
  });
});

describe('bannerMobilePath', () => {
  it('places the mobile copy beside the source and keeps forward slashes', () => {
    expect(bannerMobilePath('/var/uploads/banners/hero-1600x800.webp')).toBe(
      '/var/uploads/banners/hero-1600x800-mobile.webp',
    );
    expect(bannerMobilePath('/images/banners/a.jpg')).toBe(
      '/images/banners/a-mobile.webp',
    );
  });

  it('preserves Windows backslashes when present', () => {
    expect(bannerMobilePath('C:\\uploads\\banners\\hero.webp')).toBe(
      'C:\\uploads\\banners\\hero-mobile.webp',
    );
  });

  it('handles extensionless and bare file names without touching dots in directories', () => {
    expect(bannerMobilePath('/var/uploads/dir.v1/hero')).toBe(
      '/var/uploads/dir.v1/hero-mobile.webp',
    );
    expect(bannerMobilePath('hero.png')).toBe('hero-mobile.webp');
  });
});

describe('writeBannerMobileCopy', () => {
  let dir: string;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banner-mobile-'));
  });

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('writes a 1080px-wide WebP copy beside a large banner', async () => {
    const width = 1600;
    const height = 800;
    // Use high-entropy pixels so the 1600px source is large enough that a 1080px copy saves bytes.
    const raw = Buffer.alloc(width * height * 3);
    let state = 123456789;
    for (let i = 0; i < raw.length; i += 1) {
      state = (state * 1664525 + 1013904223) % 0x100000000;
      raw[i] = Math.floor(state / 0x1000000);
    }

    const source = path.join(dir, 'hero-1600x800.webp');
    await sharp(raw, { raw: { width, height, channels: 3 } })
      .webp({ quality: 80 })
      .toFile(source);

    const target = await writeBannerMobileCopy(source);

    expect(target).toBe(bannerMobilePath(source));
    expect(fs.existsSync(target as string)).toBe(true);
    expect(fs.statSync(target as string).size).toBeLessThan(
      fs.statSync(source).size,
    );
    const meta = await sharp(fs.readFileSync(target as string)).metadata();
    expect(meta).toMatchObject({
      format: 'webp',
      width: BANNER_MOBILE_WIDTH,
      height: 540,
    });
  });

  it('returns null and writes nothing when the copy would not be smaller', async () => {
    const source = path.join(dir, 'tiny-400x200.webp');
    await sharp({
      create: {
        width: 400,
        height: 200,
        channels: 3,
        background: { r: 10, g: 20, b: 30 },
      },
    })
      .webp({ quality: 50 })
      .toFile(source);

    const target = await writeBannerMobileCopy(source);

    expect(target).toBeNull();
    expect(fs.existsSync(bannerMobilePath(source))).toBe(false);
  });
});
