# API

REST API lives under **`src/pages/api/`**. File name `*.page.ts` → route by path (e.g. `api/order/index.page.ts` → `/api/order`).

## Conventions

- **Handler:** next-connect; CORS via `addCors` wrapper.
- **Auth:** Most routes use `withAuth` from `api/utils/authMiddleware.ts`. It reads:
  - `Authorization: Bearer <accessToken>`, or
  - Refresh token in cookie (`AUTH_REFRESH_COOKIE_NAME`).
- **Public GET (no auth):** `GET /api/prices`, `GET /api/prices/rate`, `GET /api/brand`.
- **Validation:** Zod in request handlers where used.
- **Exception, MCP and OAuth:** `api/mcp/index`, `api/mcp/oauth/**` and `api/mcp/well-known/**` (rewritten from `/.well-known/oauth-*`) don't call `addCors` or return `ResponseApi`. Those routes answer AI clients, not this site: OAuth errors are RFC 6749 `{ error, error_description }`, tokens RFC 6749 token responses, and `/api/mcp` JSON-RPC 2.0. Keep those shapes (see `docs/mcp.md`). `api/mcp/grants` is for staff on this site (the `/admin/ai-apps` page: superusers see every connection, admins their own) and uses the normal conventions.

## Main endpoint groups

| Area          | Path                                                             | Notes                                                                           |
| ------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Auth          | `api/user/signin`, `signup`, `api/user/index` (refresh)          | JWT issue/refresh                                                               |
| Cart          | `api/cart`                                                       | CRUD cart items (auth); `GET ?count=1` returns `{ count }` for the header badge |
| Favorites     | `api/favorites`                                                  | List with color ids, add, remove (auth); `GET ?ids=1` returns ids only          |
| Orders        | `api/order`, `api/order/[id]`                                    | Create, list, get (auth)                                                        |
| Admin orders  | `api/order/admin`, `api/order/admin/[id]`                        | List/update orders (admin)                                                      |
| Products      | `api/product`, `api/product/new`, `api/category`                 | List, create (admin)                                                            |
| Product feed  | `api/product/feed`                                               | One page of the endless "You might also like" feed (public); see features.md    |
| Prices        | `api/prices`, `api/prices/rate`                                  | Prices list, rate (rate public)                                                 |
| Brands        | `api/brand`                                                      | List (auth)                                                                     |
| Chat          | `api/chat/session`, `api/chat/message`                           | Sessions and messages (auth)                                                    |
| Notifications | `api/notifications`, `api/notifications/count`, `mark-read`      | In-app notifications (auth)                                                     |
| FCM           | `api/fcm/token`                                                  | Register FCM token (auth)                                                       |
| Procurement   | `api/procurement/supplier`, `product`, `api/procurement/order/*` | Suppliers, products, orders (auth)                                              |
| App version   | `api/app-version`                                                | Min versions for mobile (auth)                                                  |
| Server logs   | `api/server-logs`, `api/server-logs/[filename]`                  | Admin log access                                                                |
| Telekom       | `api/telekom/balance`                                            | `POST { balance }` with `Bearer TELEKOM_BALANCE_PUSH_SECRET` (laptop pusher)    |
| Health        | `api/ping`                                                       | No auth                                                                         |

Shared auth types: `AuthenticatedRequest` (req with `userId`, `grade`). Admin checks use `grade === ADMIN` (or equivalent) where needed.

## Approvals (Helper changes waiting)

Reading: signed-in Helper, Admin or Superuser (by the grade in the database); everyone else gets 401. Admins see everything, a Helper only their own. Response types: `src/lib/suggestions/apiTypes.ts` (browser-safe; it also explains which strings are i18n keys).

| Path                   | Query                                                                                                 | Answers                                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `api/approvals`        | `tab=waiting\|outdated\|history`, `kind=product\|price\|category\|brand`, `author=<userId>`, `cursor` | `ApprovalList`: 20 cards; the first page also has the tab counts and the authors for the filter |
| `api/approvals/counts` |                                                                                                       | `ApprovalCounts`, for the red badge and the Overview box                                        |
| `api/approvals/item`   | `itemType`, `id` (optional, comma separated)                                                          | `ApprovalItemList`: the waiting cards for one edit screen; `product` includes its prices        |

The `outdated` tab also holds failed cards until they are dismissed. The list (first page) and `item` first bring waiting cards up to date (expired, stuck, outdated). The batch job `suggestions-cleanup` also expires and fails stuck cards hourly, and deletes history 13 months after it was decided.

Deciding (POST, Admin and Superuser only; a Helper gets 403 `HELPER_NEEDS_APPROVAL`):

| Path                    | Body                                                                          | Does                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `api/approvals/approve` | `id`, `confirmed?`                                                            | Makes the change live. `CONFIRM_REQUIRED` (big price jump) until `confirmed: true`               |
| `api/approvals/reject`  | `id`, `preset?`, `reason?`, `withChildren?`                                   | Rejects. `HAS_WAITING_CHILDREN` (with `data.waitingChildren`) until `withChildren: true`         |
| `api/approvals/dismiss` | `id`                                                                          | Clears an outdated or failed card                                                                |
| `api/approvals/bulk`    | `ids` (1-20), `action=approve\|reject`, `preset?`, `reason?`, `withChildren?` | `ApprovalBulkData`: one result per id. Deletions and big price jumps stay waiting (`ONE_BY_ONE`) |

A refusal has a `code` (`ApprovalCode`); any answer about an existing card carries it as `data.card`. `FAILED` (500) means the change may be half done and is not retried.

`POST api/approvals/own` (`id`, `action=withdraw|correct`, `newValue?`) is the one approvals write a Helper may make: the author's own waiting card only, anyone else's is `NOT_FOUND`. `correct` needs `newValue`, shaped like the card's `wantedValue`; deletions and category order cannot be corrected.
