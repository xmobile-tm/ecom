import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCALES = ['ru', 'tk', 'en', 'tr', 'ch'];
const LANES = 2;
const REQUEST_TIMEOUT_MS = 60_000;
const ERROR_REST_MS = 5_000;
const MAX_CONSECUTIVE_FAILURES = 10;
const PROGRESS_EVERY = 500;

const defaultSleep = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const collectCategorySlugs = (nodes, out = []) => {
  if (!Array.isArray(nodes)) return out;
  nodes.forEach((node) => {
    if (!node) return;
    if (typeof node.slug === 'string' && node.slug.length > 0) {
      out.push(node.slug);
    }
    if (Array.isArray(node.successorCategories)) {
      collectCategorySlugs(node.successorCategories, out);
    }
  });
  return out;
};

export function pagePaths(categories = [], slugs = []) {
  const paths = [];
  const seen = new Set();

  const addForSlug = (prefix, slug) => {
    if (typeof slug !== 'string' || slug.length === 0) return;
    const encoded = encodeURIComponent(slug);
    LOCALES.forEach((locale) => {
      const pagePath = `/${locale}/${prefix}/${encoded}`;
      if (!seen.has(pagePath)) {
        seen.add(pagePath);
        paths.push(pagePath);
      }
    });
  };

  collectCategorySlugs(categories).forEach((slug) =>
    addForSlug('product-category', slug),
  );
  if (Array.isArray(slugs)) {
    slugs.forEach((slug) => addForSlug('product', slug));
  }
  return paths;
}

export async function warmPages(
  origin,
  paths,
  {
    fetch: fetchFn = globalThis.fetch,
    sleep = defaultSleep,
    log = console.log,
  } = {},
) {
  const base = origin.replace(/\/$/, '');
  const startedAllAt = Date.now();
  let nextIndex = 0;
  let completed = 0;
  let failures = 0;
  let consecutiveFailures = 0;
  let aborted = false;

  log(`Warming ${paths.length} pages on ${base}`);

  const runLane = async () => {
    while (!aborted) {
      const index = nextIndex;
      if (index >= paths.length) return;
      nextIndex += 1;

      const pagePath = paths[index];
      const startedAt = Date.now();
      let failure = null;

      try {
        const res = await fetchFn(`${base}${pagePath}`, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        // Drain the full response so Next finishes streaming and the socket can be reused.
        await res.arrayBuffer();
        // 404 counts too: getStaticProps returns notFound on API errors, which Next caches.
        if (res.status >= 400) {
          failure = `${res.status}`;
        }
      } catch (err) {
        failure = `error: ${err instanceof Error ? err.message : String(err)}`;
      }

      const elapsed = Math.max(0, Date.now() - startedAt);
      let restMs = elapsed;

      if (failure) {
        failures += 1;
        consecutiveFailures += 1;
        log(`Failed ${failure} ${pagePath}`);
        restMs = Math.max(elapsed, ERROR_REST_MS);
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          aborted = true;
        }
      } else {
        consecutiveFailures = 0;
      }

      completed += 1;
      if (completed % PROGRESS_EVERY === 0) {
        log(`Warmed ${completed}/${paths.length} pages (${failures} failures)`);
      }

      if (!aborted) {
        // Rest as long as the page took so warming backs off when the site is busy.
        await sleep(restMs);
      }
    }
  };

  await Promise.all(Array.from({ length: LANES }, () => runLane()));

  const durationMs = Math.max(0, Date.now() - startedAllAt);
  const minutes = (durationMs / 60_000).toFixed(1);

  if (aborted) {
    log(`Stopped: ${completed} pages, ${failures} failures, ${minutes} min`);
    throw new Error(
      `Stopped after ${MAX_CONSECUTIVE_FAILURES} failures in a row`,
    );
  }

  log(`Done: ${completed} pages, ${failures} failures, ${minutes} min`);
  return { pages: completed, failures, durationMs };
}

const fetchApiData = async (url, fetchFn = globalThis.fetch) => {
  const res = await fetchFn(url, {
    method: 'GET',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`${url} returned ${res.status}`);
  }
  const body = await res.json();
  if (!body || !body.success || !Array.isArray(body.data)) {
    throw new Error(`${url} returned an unexpected response`);
  }
  return body.data;
};

async function main(argv = process.argv.slice(2)) {
  const origin = argv[0];
  if (!origin) {
    throw new Error('Usage: node warm-pages.mjs <origin>');
  }
  const base = origin.replace(/\/$/, '');
  const categories = await fetchApiData(`${base}/api/category`);
  const slugs = await fetchApiData(`${base}/api/product/slugs`);
  await warmPages(base, pagePaths(categories, slugs));
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  process.on('SIGTERM', () => process.exit(143));
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
