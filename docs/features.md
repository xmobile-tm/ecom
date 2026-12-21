# Features

Short reference to major features and where they live.

## Auth

- **Sign up / sign in:** `api/user/signup`, `api/user/signin`; pages under `user/` (signin, signup, profile).
- **Session:** JWT access + refresh token (cookie). `withAuth` in API; `UserContext` on the client.
- **Roles:** `UserRole` in Prisma (e.g. FREE, ADMIN); admin routes check `grade`.

## Catalog & Storefront

- **Categories:** Tree structure (hierarchy). Includes `slug` for SEO-friendly URLs and a `popular` flag (managed in Admin UI) to control display on the homepage.
- **Popular Categories:** A prominent homepage section that automatically fetches and displays high-priority categories.
- **Products:** Core product data including prices, brands, dimensions, and tags.
- **Endless feed (mobile, issue #533):** product lists never just stop. When a category, search or sale listing ends, a "That's all that matched" line is followed by "You might also like", which keeps loading until the whole catalog has been shown, then shows an end card. The product page and home page carry the same feed under their content. `GET /api/product/feed` walks the catalog outward from an anchor category (its subtree, its siblings, the parent itself, the parent's siblings, up to the roots; see `src/lib/productFeed.ts`), in-stock products only, in the default order. Like the marketplaces' "you may also like" feeds it ignores the shopper's filters: when they cut the list short, the line reads "No more products match your filters" and the feed carries on with everything else. It leaves out whatever the continued list matched (`x.*` params, filters included) or `excludeIds` already showed. Pages are cursor-based (`cursor` = `segment.offset`). Far-off chunks of cards are swapped for empty boxes of the same height so long sessions stay light; their products stay in memory, so scrolling back needs no request. A card opened from the feed tags its `product_view` with `source: 'feed'`.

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

## Other

- **Analytics:** `pages/admin/analytics/`.
- **Server logs:** `api/server-logs`, `pages/admin/server-logs.page.tsx` (admin).
- **Slack:** Order bot and health/telekom alerts use `lib/slack/`; batch-runner sends health/balance alerts (the balance is pushed to `POST /api/telekom/balance` by a laptop script, `tools/telekom-balance-pusher/`).
