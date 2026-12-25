import { describe, expect, it } from 'vitest';

import {
  buildFeedSegments,
  decodeFeedCursor,
  encodeFeedCursor,
  FEED_START,
  FeedCategory,
  planFeedPage,
} from '@/lib/productFeed';

/*
 * Tree used below (siblings listed in display order):
 *
 *   phones            accessories      laptops
 *   ├─ iphones        ├─ cases
 *   │  ├─ pro         └─ chargers
 *   │  └─ mini
 *   ├─ galaxy
 *   └─ xiaomi
 */
const tree: FeedCategory[] = [
  { id: 'phones', predecessorId: null },
  { id: 'accessories', predecessorId: null },
  { id: 'laptops', predecessorId: null },
  { id: 'iphones', predecessorId: 'phones' },
  { id: 'galaxy', predecessorId: 'phones' },
  { id: 'xiaomi', predecessorId: 'phones' },
  { id: 'pro', predecessorId: 'iphones' },
  { id: 'mini', predecessorId: 'iphones' },
  { id: 'cases', predecessorId: 'accessories' },
  { id: 'chargers', predecessorId: 'accessories' },
];

const flat = (segments: string[][]) => segments.flat();

describe('buildFeedSegments', () => {
  it('without an anchor walks the root subtrees in display order', () => {
    expect(buildFeedSegments(tree, null)).toEqual([
      ['phones', 'iphones', 'pro', 'mini', 'galaxy', 'xiaomi'],
      ['accessories', 'cases', 'chargers'],
      ['laptops'],
    ]);
    expect(buildFeedSegments(tree, undefined)).toEqual(
      buildFeedSegments(tree, null),
    );
  });

  it('from a leaf: itself, its siblings, the parent alone, then outward', () => {
    expect(buildFeedSegments(tree, 'mini')).toEqual([
      ['mini'],
      ['pro'],
      ['iphones'],
      ['galaxy'],
      ['xiaomi'],
      ['phones'],
      ['accessories', 'cases', 'chargers'],
      ['laptops'],
    ]);
  });

  it('from a category with children: its whole subtree comes first', () => {
    expect(buildFeedSegments(tree, 'iphones')).toEqual([
      ['iphones', 'pro', 'mini'],
      ['galaxy'],
      ['xiaomi'],
      ['phones'],
      ['accessories', 'cases', 'chargers'],
      ['laptops'],
    ]);
  });

  it('from a root: its subtree, then the other roots in order', () => {
    expect(buildFeedSegments(tree, 'accessories')).toEqual([
      ['accessories', 'cases', 'chargers'],
      ['phones', 'iphones', 'pro', 'mini', 'galaxy', 'xiaomi'],
      ['laptops'],
    ]);
  });

  it('an anchor the tree does not know falls back to the whole catalog', () => {
    expect(buildFeedSegments(tree, 'deleted-category')).toEqual(
      buildFeedSegments(tree, null),
    );
  });

  it('treats a child whose parent is missing as a root', () => {
    const cats: FeedCategory[] = [
      { id: 'a', predecessorId: null },
      { id: 'orphan', predecessorId: 'gone' },
    ];
    expect(buildFeedSegments(cats, null)).toEqual([['a'], ['orphan']]);
    expect(buildFeedSegments(cats, 'orphan')).toEqual([['orphan'], ['a']]);
  });

  it('survives a self-parent and a two-node cycle, listing each id once', () => {
    const cats: FeedCategory[] = [
      { id: 'root', predecessorId: null },
      { id: 'self', predecessorId: 'self' },
      { id: 'x', predecessorId: 'y' },
      { id: 'y', predecessorId: 'x' },
    ];
    [null, 'root', 'self', 'x', 'y'].forEach((anchor) => {
      const ids = flat(buildFeedSegments(cats, anchor));
      expect(ids.sort()).toEqual(['root', 'self', 'x', 'y']);
    });
  });

  it('returns nothing for an empty tree', () => {
    expect(buildFeedSegments([], null)).toEqual([]);
    expect(buildFeedSegments([], 'a')).toEqual([]);
  });

  it('never repeats or drops a category, for random trees and anchors', () => {
    // Small deterministic PRNG so a failure reproduces.
    let seed = 42;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    for (let run = 0; run < 200; run += 1) {
      const size = 1 + Math.floor(rand() * 30);
      const cats: FeedCategory[] = [];
      for (let i = 0; i < size; i += 1) {
        const roll = rand();
        let predecessorId: string | null = null;
        if (roll < 0.6 && i > 0) predecessorId = `c${Math.floor(rand() * i)}`;
        else if (roll < 0.7)
          predecessorId = `c${Math.floor(rand() * size)}`; // may cycle
        else if (roll < 0.75) predecessorId = 'missing';
        cats.push({ id: `c${i}`, predecessorId });
      }
      const anchor = rand() < 0.9 ? `c${Math.floor(rand() * size)}` : null;
      const segments = buildFeedSegments(cats, anchor);
      const ids = flat(segments);
      expect(new Set(ids).size).toBe(ids.length);
      expect([...ids].sort()).toEqual(cats.map(({ id }) => id).sort());
      expect(segments.every((segment) => segment.length > 0)).toBe(true);
      if (anchor) expect(segments[0][0]).toBe(anchor);
    }
  });
});

describe('feed cursor', () => {
  it('starts at the beginning without a cursor', () => {
    expect(decodeFeedCursor(undefined)).toEqual(FEED_START);
    expect(decodeFeedCursor(null)).toEqual(FEED_START);
    expect(decodeFeedCursor('')).toEqual(FEED_START);
  });

  it('round-trips', () => {
    const cursor = { segment: 12, offset: 340 };
    expect(encodeFeedCursor(cursor)).toBe('12.340');
    expect(decodeFeedCursor(encodeFeedCursor(cursor))).toEqual(cursor);
    expect(decodeFeedCursor('0.0')).toEqual({ segment: 0, offset: 0 });
  });

  it.each([
    'abc',
    '1',
    '1.',
    '.1',
    '-1.0',
    '1.-2',
    '1.2.3',
    '1,2',
    ' 1.2',
    '1.2 ',
    '1e3.0',
    '12345.0', // segment: at most 4 digits
    '1.1234567', // offset: at most 6 digits
  ])('rejects %j', (value) => {
    expect(decodeFeedCursor(value)).toBeNull();
  });
});

describe('planFeedPage', () => {
  it('fills a page inside one segment', () => {
    expect(planFeedPage([50], FEED_START, 20)).toEqual({
      slices: [{ segment: 0, skip: 0, take: 20 }],
      next: { segment: 0, offset: 20 },
    });
  });

  it('crosses segment boundaries and steps over empty ones without a slice', () => {
    expect(planFeedPage([3, 0, 0, 5, 30], FEED_START, 20)).toEqual({
      slices: [
        { segment: 0, skip: 0, take: 3 },
        { segment: 3, skip: 0, take: 5 },
        { segment: 4, skip: 0, take: 12 },
      ],
      next: { segment: 4, offset: 12 },
    });
  });

  it('continues from a cursor in the middle of a segment', () => {
    expect(planFeedPage([25, 10], { segment: 0, offset: 20 }, 20)).toEqual({
      slices: [
        { segment: 0, skip: 20, take: 5 },
        { segment: 1, skip: 0, take: 10 },
      ],
      next: null,
    });
  });

  it('an exact fill that ends a segment points past the empties after it', () => {
    expect(planFeedPage([20, 0, 0, 7], FEED_START, 20)).toEqual({
      slices: [{ segment: 0, skip: 0, take: 20 }],
      next: { segment: 3, offset: 0 },
    });
  });

  it('an exact fill of the last products returns a null cursor', () => {
    expect(planFeedPage([20, 0, 0], FEED_START, 20)).toEqual({
      slices: [{ segment: 0, skip: 0, take: 20 }],
      next: null,
    });
  });

  it('a page bigger than everything takes it all and ends', () => {
    expect(planFeedPage([2, 3], FEED_START, 100)).toEqual({
      slices: [
        { segment: 0, skip: 0, take: 2 },
        { segment: 1, skip: 0, take: 3 },
      ],
      next: null,
    });
  });

  it('all-empty segments and no segments end at once', () => {
    expect(planFeedPage([0, 0, 0], FEED_START, 20)).toEqual({
      slices: [],
      next: null,
    });
    expect(planFeedPage([], FEED_START, 20)).toEqual({
      slices: [],
      next: null,
    });
  });

  it('a cursor past the last segment ends', () => {
    expect(planFeedPage([5, 5], { segment: 7, offset: 0 }, 20)).toEqual({
      slices: [],
      next: null,
    });
  });

  it('an offset past its segment moves on to the next', () => {
    expect(planFeedPage([5, 4], { segment: 0, offset: 99 }, 20)).toEqual({
      slices: [{ segment: 1, skip: 0, take: 4 }],
      next: null,
    });
  });

  it('paging until the end visits every product exactly once', () => {
    const counts = [7, 0, 41, 3, 0, 0, 19, 1];
    const seen: string[] = [];
    let cursor: ReturnType<typeof planFeedPage>['next'] = FEED_START;
    let pages = 0;
    while (cursor) {
      const { slices, next } = planFeedPage(counts, cursor, 20);
      const size = slices.reduce((sum, { take }) => sum + take, 0);
      if (next) expect(size).toBe(20);
      slices.forEach(({ segment, skip, take }) => {
        for (let i = skip; i < skip + take; i += 1)
          seen.push(`${segment}:${i}`);
      });
      cursor = next;
      pages += 1;
      expect(pages).toBeLessThan(100);
    }
    const total = counts.reduce((a, b) => a + b, 0);
    expect(seen.length).toBe(total);
    expect(new Set(seen).size).toBe(total);
  });
});
