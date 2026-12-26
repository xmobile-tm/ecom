import fs from 'fs';
import type { NextApiRequest, NextApiResponse } from 'next';
import { getRouteMatcher } from 'next/dist/shared/lib/router/utils/route-matcher';
import { getRouteRegex } from 'next/dist/shared/lib/router/utils/route-regex';
import { createMocks, RequestMethod } from 'node-mocks-http';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import handler from '@/pages/api/media/[...path].page';

// The route's own matcher, so a test sends a URL and the handler gets the same
// decoded segments as in production.
const matchRoute = getRouteMatcher(getRouteRegex('/api/media/[...path]'));

const SECRET = 'DATABASE_URL=secret';

describe('/api/media', () => {
  let root: string;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'media-route-'));
    const write = (file: string, content: string) => {
      const full = path.join(root, file);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    };
    write('.env', SECRET);
    write('images/categories/cat.webp', 'category');
    write('images/categories/nested/deep.webp', SECRET);
    write('images/categories-private/x.webp', SECRET);
    write('images/banners/banner.png', 'banner');
    write('images/products/phone 1.jpg', 'original');
    write('images/compressed/products/bad/phone.webp', 'bad');
    write('images/compressed/products/good/phone.webp', 'good');
    write('images/compressed/products/secret.txt', SECRET);

    const images = path.join(root, 'images');
    vi.stubEnv('CATEGORY_IMAGES_DIR', path.join(images, 'categories'));
    // A trailing slash, as an .env may have it.
    vi.stubEnv('BANNER_IMAGES_DIR', `${path.join(images, 'banners')}/`);
    vi.stubEnv('PRODUCT_IMAGES_DIR', path.join(images, 'products'));
    vi.stubEnv(
      'COMPRESSED_PRODUCT_IMAGES_DIR',
      path.join(images, 'compressed/products'),
    );
  });

  afterAll(() => {
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  });

  function call(url: string, method: RequestMethod = 'GET') {
    const params = matchRoute(url);
    if (params === false) throw new Error(`${url} is not a media URL`);
    const { req, res } = createMocks({ method, url, query: params });
    handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    return {
      status: res._getStatusCode(),
      body: String(res._getData()),
      type: res.getHeader('Content-Type'),
      cache: res.getHeader('Cache-Control'),
    };
  }

  it.each([
    ['/api/media/category/cat.webp', 'category', 'image/webp'],
    ['/api/media/banner/banner.png', 'banner', 'image/png'],
    ['/api/media/product/original/phone%201.jpg', 'original', 'image/jpeg'],
    ['/api/media/product/bad/phone.webp', 'bad', 'image/webp'],
    ['/api/media/product/good/phone.webp', 'good', 'image/webp'],
  ])('serves %s', (url, body, type) => {
    expect(call(url)).toEqual({
      status: 200,
      body,
      type,
      cache: 'public, max-age=2592000, immutable',
    });
  });

  it.each([
    ['category', '/api/media/category/..%2F..%2F.env'],
    ['banner', '/api/media/banner/..%2F..%2F.env'],
    ['original', '/api/media/product/original/..%2F..%2F.env'],
    ['compressed', '/api/media/product/bad/..%2F..%2F..%2F..%2F.env'],
    [
      'lower-case and encoded dots',
      '/api/media/category/%2e%2e%2f%2e%2e%2f.env',
    ],
    ['out and back in', '/api/media/category/x%2F..%2F..%2F..%2F.env'],
    [
      'a folder whose name starts the same',
      '/api/media/category/..%2Fcategories-private%2Fx.webp',
    ],
    ['a sub-folder', '/api/media/category/nested%2Fdeep.webp'],
    ['next to the tiers', '/api/media/product/good/..%2Fsecret.txt'],
  ])('does not leave the image folder: %s', (_name, url) => {
    const { status, body } = call(url);
    expect(status).toBe(404);
    expect(body).not.toContain('secret');
  });

  it('does not serve an absolute path', () => {
    const env = encodeURIComponent(path.join(root, '.env'));
    expect(call(`/api/media/category/${env}`).status).toBe(404);
  });

  it.each([
    ['the folder itself', '/api/media/category/.'],
    ['a directory', '/api/media/category/nested'],
    ['a null byte', '/api/media/category/cat.webp%00.png'],
    ['a missing file', '/api/media/category/none.webp'],
    ['an unknown kind', '/api/media/other/cat.webp'],
    ['an unknown tier', '/api/media/product/huge/phone.webp'],
    ['too many segments', '/api/media/category/nested/deep.webp'],
  ])('answers 404 for %s', (_name, url) => {
    expect(call(url).status).toBe(404);
  });

  it('answers 404 when the folder is not configured', () => {
    const dir = process.env.CATEGORY_IMAGES_DIR as string;
    vi.stubEnv('CATEGORY_IMAGES_DIR', '');
    expect(call('/api/media/category/package.json').status).toBe(404);
    vi.stubEnv('CATEGORY_IMAGES_DIR', dir);
  });

  it('accepts a folder relative to the project, and keeps to it', () => {
    const dir = process.env.CATEGORY_IMAGES_DIR as string;
    vi.stubEnv('CATEGORY_IMAGES_DIR', 'public');
    expect(call('/api/media/category/robots.txt').status).toBe(200);
    expect(call('/api/media/category/..%2Fpackage.json').status).toBe(404);
    vi.stubEnv('CATEGORY_IMAGES_DIR', dir);
  });

  it('allows only GET', () => {
    expect(call('/api/media/category/cat.webp', 'POST').status).toBe(405);
  });
});
