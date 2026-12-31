/**
 * Page-load timings: the vocabulary shared by the client tracker, the rollup,
 * the dashboard and the seed script. Pure data, no I/O: it ships to browsers.
 */

/** Longest timing we store. The client clamps to it; the server rejects more. */
export const MAX_LOAD_MS = 300_000;

/**
 * The kinds of page a load is grouped by. A closed list, because the values
 * become rollup rows that are kept forever: never a path or a slug.
 */
export const PAGE_TYPES = [
  'home',
  'category',
  'product',
  'sale',
  'secondHand',
  'cart',
  'checkout',
  'favorites',
  'orders',
  'account',
  'chat',
  'other',
] as const;
export type PageType = (typeof PAGE_TYPES)[number];

/** Which address served the page: ours, or the relay used on a VPN. */
export const LOAD_SITES = ['main', 'relay'] as const;
export type LoadSite = (typeof LOAD_SITES)[number];

/**
 * Upper bounds (inclusive, in ms) of the ranges load times are counted in.
 * Percentiles can't be combined across days, but counts per range can be
 * summed, so a percentile over any period comes from these. The bounds are
 * `dimensionValue`s of rows kept forever: adding one splits only future days,
 * and removing or moving one breaks the stored history.
 */
export const LOAD_BUCKETS = [
  100,
  200,
  300,
  400,
  500,
  600,
  700,
  800,
  900,
  1000,
  1200,
  1400,
  1600,
  1800,
  2000,
  2500,
  3000,
  3500,
  4000,
  5000,
  6000,
  7000,
  8000,
  10_000,
  12_000,
  15_000,
  20_000,
  30_000,
  45_000,
  60_000,
  MAX_LOAD_MS,
] as const;

/** The headline: 75% of loads were at least this fast. */
export const LOAD_PERCENTILE = 0.75;
