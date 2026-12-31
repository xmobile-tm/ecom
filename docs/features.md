# Features

Short reference to major features and where they live.

## Auth

- **Sign up / sign in:** `api/user/signup`, `api/user/signin`; pages under `user/` (signin, signup, profile).
- **Session:** JWT access + refresh token (cookie). `withAuth` in API; `UserContext` on the client.
- **Roles:** `UserRole` in Prisma (FREE, HELPER, ADMIN, SUPERUSER); admin routes check `grade`. A HELPER is a customer on the shop and sees the admin panel like an ADMIN, but changes to products, prices, categories and brands wait for approval (`/admin/approvals`) and every other admin change is refused. See [api.md](api.md#approvals-helper-changes-waiting).

## Catalog & Storefront

- **Categories:** Tree structure (hierarchy). Includes `slug` for SEO-friendly URLs and a `popular` flag (managed in Admin UI) to control display on the homepage.
- **Popular Categories:** A prominent homepage section that automatically fetches and displays high-priority categories.
- **Products:** Core product data including prices, brands, dimensions, and tags.
- **Endless feed (issue #533):** product lists never just stop. On phones and computers alike, a category, search or sale listing loads on as it is scrolled (there are no page numbers), and when it ends, a "That's all that matched" line is followed by "You might also like", which keeps loading until the whole catalog has been shown, then shows an end card. The product page and home page (home search included) carry the same feed under their content. `GET /api/product/feed` walks the catalog outward from an anchor category (its subtree, its siblings, the parent itself, the parent's siblings, up to the roots; see `src/lib/productFeed.ts`), in-stock products only, in the default order. Like the marketplaces' "you may also like" feeds it ignores the shopper's filters: when they cut the list short, the line reads "No more products match your filters" and the feed carries on with everything else. It leaves out whatever the continued list matched (`x.*` params, filters included) or `excludeIds` already showed. Pages are cursor-based (`cursor` = `segment.offset`). Far-off chunks of cards are swapped for empty boxes of the same height so long sessions stay light; their products stay in memory, so scrolling back needs no request. A card opened from the feed tags its `product_view` with `source: 'feed'`.

## Cart & checkout

- **Cart:** `api/cart` (CRUD); cart state/UI in `pages/cart/`, `components/AddToCart`. The header/bottom-nav item count lives in `lib/CartContext` (fetched once via `?count=1`, then updated locally on add/remove/order).
- **Checkout:** `pages/cart/checkout/` (flow + success). Orders created via `api/order`.

## Favorites

- **Favorites:** `api/favorites` (list, add, remove) for signed-in users, stored in the `_UserFavorites` join table. Heart state lives in `lib/FavoritesContext`, seeded from the session in `api/user`; the list is at `pages/favorites/`. It reuses the catalog's filter rail, sort and mobile sheet, but filters in the browser (`lib/favoritesFilter`), because `api/favorites` sends the whole list unpaged.

## Orders

- **Customer:** List/detail in `pages/orders/`; create via API from checkout.
- **Admin:** `pages/admin/orders/`, `api/order/admin` — list, update status/notes.

## Procurement

- **Suppliers/products:** `api/procurement/supplier`, `api/procurement/product`; UI in `pages/admin/procurement/`.
- **Orders:** `api/procurement/order/*` (prices, quantities, etc.); procurement orders and history in schema.

## Chat

- **REST:** Sessions and messages in `api/chat/*`.
- **Realtime:** WebSocket server `src/ws-server/`; client in `WebSocketContext`, `ChatContext`; UI in `components/chat/`.

## Notifications & FCM

- **In-app:** `api/notifications`, `api/notifications/count`, `mark-read`; models `InAppNotification`, `FCMToken`.
- **Push:** Firebase Cloud Messaging. Client: `lib/fcm/`; server: `api/fcm/token`, WS server FCM. **Setup:** [fcm-setup.md](fcm-setup.md).

## i18n

- **next-intl.** Locales in `src/i18n/` (e.g. `ru.json`, `tr.json`). Used across pages and components.

## App version (mobile)

- **Backend:** `AppVersion` model; `api/app-version` returns min versions per platform.
- **Admin UI:** `pages/admin/app-version.page.tsx`.

## Admin panel (`/admin`)

One shell for all staff tools, in `src/pages/admin/` (every page is wrapped in `AdminLayout`, `src/pages/components/admin/`).

- **Access**: each page exports `getServerSideProps = adminServerSideProps()` (HELPER, ADMIN, SUPERUSER; `staffOnly` leaves HELPER out) or `adminServerSideProps(true)` (SUPERUSER only). Customers and guests are redirected home. API routes check the role again (`api/utils/staffAuth.ts`); client code uses `isStaffGrade` / `isSuperuserGrade` from `src/lib/roles.ts` instead of inline grade lists.
- **Menu**: `src/pages/components/admin/adminNav.ts`. "Main" group for staff, "System" group: Connected AI apps for staff (an admin sees only their own connections), the rest (`superuserOnly`) for SUPERUSER only. Prices (3 tools) and Products (Edit products `/admin/products/edit`, Not shown to customers `/admin/products/hidden`, Bulk edit for SUPERUSER only) are expand/collapse-only parents; `/admin/prices` and `/admin/products` redirect (307, `next.config.mjs`) to their first sub-page. Colors (`/admin/colors`) is its own item below Brands; the old `/admin/prices/colors` redirects there. The Store/Admin switch sits right before the profile in both headers.
- **Overview** (`/admin`): one call to `/api/admin/overview` (chats waiting, orders needing action, stale prices and rate, hidden products); analytics load separately and lazily.
- **Chat**: `/admin/chat` (two columns). Staff have no floating chat bubble.
- **Shop entry points**: "Admin panel" button in the shop header (staff only) and a single "Admin panel" row on the profile page.
- **Old addresses** (`/orders` for staff, `/analytics`, `/products` tools, etc.) redirect permanently to `/admin/...` (see `next.config.mjs`).

To add a menu item: create `src/pages/admin/<name>.page.tsx` wrapped in `AdminLayout` with the right `getServerSideProps`, add an entry to `adminNav.ts`, and add the label key to all 5 locale files (`ch` must be Chärjew, not copied from `tk`). `tests/unit/pages/lib/adminPageAccess.test.ts` fails if a page lacks a guard.

## Other

- **Analytics:** `pages/admin/analytics/`.
- **Server logs:** `api/server-logs`, `pages/admin/server-logs.page.tsx` (admin).
- **Slack:** Order bot and health/telekom alerts use `lib/slack/`; batch-runner sends health/balance alerts (the balance is pushed to `POST /api/telekom/balance` by a laptop script, `tools/telekom-balance-pusher/`).
