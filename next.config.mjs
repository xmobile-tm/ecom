/** @type {import('next').NextConfig} */

const localMediaOrigin = process.env.LOCAL_NGINX_MEDIA_ORIGIN?.replace(
  /\/$/,
  '',
);

const nextConfig = {
  reactStrictMode: false,
  swcMinify: true, // Force minification
  compress: true, // Enable gzip/brotli compression
  pageExtensions: ['page.tsx', 'page.ts'],
  i18n: {
    locales: ['en', 'ru', 'tk', 'ch', 'tr'],
    defaultLocale: 'ru',
    localeDetection: false,
  },
  staticPageGenerationTimeout: 180,
  transpilePackages: ['@glideapps/glide-data-grid'],
};

// OAuth discovery for the MCP server (/api/mcp). Clients look for these at
// the site root, so they are rewritten to API routes, which 404 while
// MCP_ENABLED is off. No `locale: false`: with i18n on, Next matches rewrites
// against the path with its locale added, so such a source never matched.
const mcpRewrites = [
  {
    source: '/.well-known/oauth-protected-resource',
    destination: '/api/mcp/well-known/protected-resource',
  },
  {
    source: '/.well-known/oauth-protected-resource/api/mcp',
    destination: '/api/mcp/well-known/protected-resource',
  },
  {
    source: '/.well-known/oauth-authorization-server',
    destination: '/api/mcp/well-known/authorization-server',
  },
];

let mediaRewrites = [];
if (localMediaOrigin) {
  mediaRewrites = [
    {
      source: '/media/:path*',
      destination: `${localMediaOrigin}/media/:path*`,
    },
  ];
} else if (process.env.NODE_ENV === 'development') {
  // Local dev without a Docker nginx: serve uploaded media (e.g. banners) from
  // disk via the /api/media fallback route. Dev-only — production serves /media
  // through its own web server, so this rewrite is never added there.
  mediaRewrites = [
    {
      source: '/media/:path*',
      destination: '/api/media/:path*',
    },
  ];
}

nextConfig.rewrites = async () => [...mcpRewrites, ...mediaRewrites];

// The MCP consent page and the sign-in page that leads to it never load in a
// frame, so neither can be clickjacked into an approval. Set here as well as
// by the consent page itself, so they hold however the page is reached.
const noFraming = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
];
// Images in public/ (logos, flags, icons). Next marks them max-age=0, so every
// page asked the server again, a slow round trip from TM on a VPN. A day's cache
// also lets the relay keep them. Their names do get reused: a replaced file can
// show for up to a day.
const PUBLIC_IMAGE_DIRS = [
  'logo',
  'flags',
  'icons',
  'app-download',
  'cart',
  'footer',
  'orders',
  'profile',
];
const publicImageCache = PUBLIC_IMAGE_DIRS.map((dir) => ({
  source: `/${dir}/:path*`,
  headers: [
    {
      key: 'Cache-Control',
      value: 'public, max-age=86400, stale-while-revalidate=604800',
    },
  ],
}));
// Old staff-tool addresses moved under /admin. Permanent, and Next keeps the
// query string and (with i18n) the locale prefix. The more specific
// bulk-edit rule (tab=prices) must come first.
export const adminRedirects = [
  {
    source: '/product/bulk-edit',
    has: [{ type: 'query', key: 'tab', value: 'prices' }],
    destination: '/admin/prices/sheet',
    permanent: true,
  },
  ...[
    ['/product/bulk-edit', '/admin/bulk-edit'],
    ['/orders/admin', '/admin/orders'],
    ['/orders/admin/:id', '/admin/orders/:id'],
    ['/product/overview', '/admin/products/edit'],
    ['/user/category-hierarchy', '/admin/categories'],
    ['/user/brand-order', '/admin/brands'],
    ['/product/update-prices', '/admin/prices/update'],
    ['/product/price-list', '/admin/prices/sheet'],
    ['/admin/prices/bulk-upload', '/admin/prices/sheet'],
    ['/admin/prices/list', '/admin/prices/sheet'],
    ['/product/update-colors', '/admin/colors'],
    ['/admin/prices/colors', '/admin/colors'],
    ['/procurement', '/admin/procurement'],
    ['/server-logs', '/admin/server-logs'],
    ['/analytics', '/admin/analytics'],
  ].map(([source, destination]) => ({ source, destination, permanent: true })),
];
// Parent menu items with no page of their own. Temporary (307), so a browser
// never caches which sub-page opens first.
export const adminEntryRedirects = [
  ['/admin/products', '/admin/products/edit'],
  ['/admin/prices', '/admin/prices/update'],
].map(([source, destination]) => ({ source, destination, permanent: false }));
nextConfig.redirects = async () => [...adminRedirects, ...adminEntryRedirects];

nextConfig.headers = async () => [
  { source: '/oauth/:path*', headers: noFraming },
  { source: '/user/signin', headers: noFraming },
  ...publicImageCache,
];

export default nextConfig;
