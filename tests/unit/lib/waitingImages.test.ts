import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createCompressedImgUrl } from '@/lib/productImages';
import {
  deleteWaitingImage,
  findWaitingRefs,
  isWaitingRef,
  readWaitingImage,
  sweepWaitingImages,
  waitingImageExists,
  waitingRefOwner,
} from '@/lib/suggestions/waitingImageFiles';
import {
  publishWaitingCategoryImage,
  publishWaitingProductImage,
  saveWaitingImage,
} from '@/lib/suggestions/waitingImages';

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock('@/lib/dbClient', () => ({
  default: { suggestion: { findMany } },
}));

const OWNER = '11111111-2222-4333-8444-555555555555';
const HOUR = 60 * 60 * 1000;

const picture = (width = 900, height = 700) =>
  sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 10, g: 120, b: 200 },
    },
  })
    .png()
    .toBuffer();

let root: string;
let area: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'waiting-images-'));
  area = path.join(root, 'waiting');
  vi.stubEnv('WAITING_IMAGES_DIR', area);
  vi.stubEnv('PRODUCT_IMAGES_DIR', path.join(root, 'products'));
  vi.stubEnv('COMPRESSED_PRODUCT_IMAGES_DIR', path.join(root, 'compressed'));
  vi.stubEnv('CATEGORY_IMAGES_DIR', path.join(root, 'categories'));
  findMany.mockReset().mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

const files = () => (fs.existsSync(area) ? fs.readdirSync(area).sort() : []);

const age = (ms: number) => {
  const then = new Date(Date.now() - ms);
  files().forEach((name) => fs.utimesSync(path.join(area, name), then, then));
};

describe('saving and reading', () => {
  it('keeps the picture and a small preview, under its owner', async () => {
    const ref = await saveWaitingImage(OWNER, await picture());
    expect(isWaitingRef(ref)).toBe(true);
    expect(waitingRefOwner(ref)).toBe(OWNER);
    expect(await waitingImageExists(ref)).toBe(true);
    expect(files()).toHaveLength(2);

    const full = (await readWaitingImage(ref))!;
    expect(full.contentType).toBe('image/png');
    expect((await sharp(full.buffer).metadata()).width).toBe(900);
    const small = (await readWaitingImage(ref, { preview: true }))!;
    expect(small.contentType).toBe('image/webp');
    expect((await sharp(small.buffer).metadata()).width).toBe(600);

    await deleteWaitingImage(ref);
    expect(files()).toEqual([]);
    expect(await readWaitingImage(ref)).toBeNull();
    expect(await waitingImageExists(ref)).toBe(false);
  });

  it.each([
    ['not a picture', async () => Buffer.from('<svg onload="x"/>'), /JPEG/],
    ['a tiny one', async () => picture(50, 400), /at least/],
    ['too many pixels', async () => picture(5100, 5000), /megapixels/],
    ['over 10 MB', async () => Buffer.alloc(10 * 1024 * 1024 + 1), /10 MB/],
  ])('refuses %s, saying why', async (_name, make, reason) => {
    await expect(saveWaitingImage(OWNER, await make())).rejects.toMatchObject({
      code: 'INVALID',
      message: expect.stringMatching(reason),
    });
    expect(files()).toEqual([]);
  });

  it('reads nothing outside the area', async () => {
    fs.writeFileSync(path.join(root, 'secret.jpg'), 'secret');
    const uuid = '99999999-2222-4333-8444-555555555555';
    const bad = [
      'waiting:../secret.jpg',
      `waiting:../x_${uuid}.jpg`,
      `waiting:a_${uuid}.jpg/../../secret.jpg`,
      `waiting:a_${uuid}.preview.webp`,
      `waiting:a_${uuid}.svg`,
      `a_${uuid}.jpg`,
    ];
    for (const ref of bad) {
      expect(isWaitingRef(ref)).toBe(false);
      // eslint-disable-next-line no-await-in-loop
      expect(await readWaitingImage(ref)).toBeNull();
    }
    await expect(saveWaitingImage('../x', await picture())).rejects.toThrow();
  });

  it('finds refs at any depth', () => {
    const ref = `waiting:${OWNER}_99999999-2222-4333-8444-555555555555.jpg`;
    expect(
      findWaitingRefs({ images: ['a.jpg', ref], more: [{ img: ref }], n: 1 }),
    ).toEqual([ref]);
    expect(findWaitingRefs(null)).toEqual([]);
  });
});

describe('the size cap', () => {
  it('sweeps once before refusing', async () => {
    const first = await saveWaitingImage(OWNER, await picture());
    const used = files().reduce(
      (sum, name) => sum + fs.statSync(path.join(area, name)).size,
      0,
    );
    const maxBytes = used + 10;

    // Still needed: nothing can be freed.
    age(2 * HOUR);
    findMany.mockResolvedValue([{ newValue: [first] }]);
    await expect(
      saveWaitingImage(OWNER, await picture(), { maxBytes }),
    ).rejects.toMatchObject({ code: 'FULL' });
    expect(files()).toHaveLength(2);

    findMany.mockResolvedValue([]);
    const second = await saveWaitingImage(OWNER, await picture(), { maxBytes });
    expect(await waitingImageExists(second)).toBe(true);
    expect(await waitingImageExists(first)).toBe(false);
  });

  it('cannot be raced', async () => {
    const bytes = await picture();
    await saveWaitingImage(OWNER, bytes);
    const one = files().reduce(
      (sum, name) => sum + fs.statSync(path.join(area, name)).size,
      0,
    );
    const results = await Promise.allSettled(
      [1, 2, 3].map(() =>
        saveWaitingImage(OWNER, bytes, { maxBytes: 2 * one + 10 }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(files()).toHaveLength(4);
  });
});

describe('publishing', () => {
  it('copies a product picture as it is, with compressed copies', async () => {
    const ref = await saveWaitingImage(OWNER, await picture());
    const stored = await publishWaitingProductImage(ref);
    expect(path.dirname(stored)).toBe(path.join(root, 'products'));
    expect(path.extname(stored)).toBe('.png');
    expect(
      fs.readFileSync(stored).equals((await readWaitingImage(ref))!.buffer),
    ).toBe(true);
    expect(fs.existsSync(createCompressedImgUrl(stored, 'bad')!)).toBe(true);
    expect(fs.existsSync(createCompressedImgUrl(stored, 'good')!)).toBe(true);
    expect(await waitingImageExists(ref)).toBe(true);
  });

  it('stores a category picture like other category images', async () => {
    const ref = await saveWaitingImage(OWNER, await picture());
    const stored = await publishWaitingCategoryImage(ref);
    expect(path.dirname(stored)).toBe(path.join(root, 'categories'));
    expect((await sharp(fs.readFileSync(stored)).metadata()).width).toBe(720);
  });

  it('refuses a picture that is gone', async () => {
    const ref = await saveWaitingImage(OWNER, await picture());
    await deleteWaitingImage(ref);
    await expect(publishWaitingProductImage(ref)).rejects.toMatchObject({
      code: 'INVALID',
    });
  });
});

describe('sweepWaitingImages', () => {
  it('is 0 without a folder', async () => {
    expect(await sweepWaitingImages()).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('keeps what suggestions need and what is new', async () => {
    const kept = await saveWaitingImage(OWNER, await picture());
    const unused = await saveWaitingImage(OWNER, await picture());
    fs.writeFileSync(path.join(area, 'notes.txt'), 'not ours');

    expect(await sweepWaitingImages()).toBe(0);
    expect(files()).toHaveLength(5);

    age(2 * HOUR);
    findMany.mockResolvedValue([{ newValue: { images: [kept] } }]);
    expect(await sweepWaitingImages()).toBe(1);
    expect(await waitingImageExists(kept)).toBe(true);
    expect(await waitingImageExists(unused)).toBe(false);
    expect(files()).toHaveLength(3);
    expect(files()).toContain('notes.txt');
  });

  it('asks only for waiting rows and recent open closed cards', async () => {
    await saveWaitingImage(OWNER, await picture());
    const now = new Date(Date.now() + 2 * HOUR);
    await sweepWaitingImages({ now });
    expect(findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { status: { in: ['WAITING', 'APPLYING'] } },
          {
            status: { in: ['OUTDATED', 'FAILED'] },
            dismissedAt: null,
            decidedAt: { gt: new Date(now.getTime() - 14 * 24 * HOUR) },
          },
        ],
      },
      select: { newValue: true },
    });
  });
});
