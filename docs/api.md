# API

REST API lives under **`src/pages/api/`**. File name `*.page.ts` → route by path (e.g. `api/order/index.page.ts` → `/api/order`).

## Conventions

- **Handler:** next-connect; CORS via `addCors` wrapper.
- **Auth:** Most routes use `withAuth` from `api/utils/authMiddleware.ts`. It reads:
  - `Authorization: Bearer <accessToken>`, or
  - Refresh token in cookie (`AUTH_REFRESH_COOKIE_NAME`).
- **Public GET (no auth):** `GET /api/prices?id=<id>` (one price), `GET /api/brand`, `GET /api/colors`. The full price list (`GET /api/prices` without `id`) and `GET /api/prices/rate` are staff only.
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
| Prices        | `api/prices`, `api/prices/rate`                                  | Prices list, rates (staff); `GET ?id=` returns one price (public)               |
| Brands        | `api/brand`                                                      | List (auth)                                                                     |
| Chat          | `api/chat/{session,message,orders,products}`                     | Sessions, messages, and orders/products to mention (auth)                       |
| Notifications | `api/notifications`, `api/notifications/count`, `mark-read`      | In-app notifications (auth)                                                     |
| FCM           | `api/fcm/token`                                                  | Register FCM token (auth)                                                       |
| Procurement   | `api/procurement/supplier`, `product`, `api/procurement/order/*` | Suppliers, products, orders (auth)                                              |
| App version   | `api/app-version`                                                | Min versions for mobile (auth)                                                  |
| Mascot        | `api/mascot-config`                                              | `GET` Max's settings (public); `PUT { master, settings }` (staff)               |
| Server logs   | `api/server-logs`, `api/server-logs/[filename]`                  | Admin log access                                                                |
| Telekom       | `api/telekom/balance`                                            | `POST { balance }` with `Bearer TELEKOM_BALANCE_PUSH_SECRET` (laptop pusher)    |
| Health        | `api/ping`                                                       | No auth                                                                         |

Shared auth types: `AuthenticatedRequest` (req with `userId`, `grade`). Admin checks use `grade === ADMIN` (or equivalent) where needed.

## Approvals (Helper changes waiting)

### Waiting pictures

A picture a Helper uploads is not public until approved. It lives in a private folder ([environment.md](environment.md), `WAITING_IMAGES_DIR`), and a suggestion's payload names it as `waiting:<ownerUserId>_<uuid>.<ext>` (`ext`: `jpg`, `png` or `webp`). Approval copies it among the live images; the hourly `suggestions-cleanup` job deletes pictures no suggestion needs any more. The folder is capped at about 500 MB: an upload that does not fit is refused with `409` `SUGGESTION_IMAGES_FULL`, a file that fails the image checks with `400` `SUGGESTION_INVALID`.

`GET api/approvals/image?ref=<waiting ref>[&preview=1]` returns the picture; `preview=1` returns a WebP at most 600 px wide, for lists. Admin, Superuser and the Helper who uploaded it only: guests and customers get 401, another Helper 404, a malformed `ref` 400. The answer is `Cache-Control: private`.

It needs `Authorization: Bearer`, which an `<img src>` cannot send (the refresh cookie alone is refused). The UI fetches it with the signed-in fetch helper, shows `URL.createObjectURL(blob)` and revokes that URL when the picture goes away. Ask for the preview unless the picture is opened full size.

### What a Helper's write answers

A covered change is not made: the answer is `202` with `success: false`, `code: SENT_FOR_APPROVAL` and `data` (`SentForApprovalData`, `src/lib/approvalCodes.ts`): `suggestionIds`, `replaced` (the Helper's earlier waiting changes these took the place of) and, when the request suggests new things, `placeholderIds`. Covered for categories and brands: `POST` and `PUT` on `api/category` and `api/brand`, and `POST api/category/hierarchy`. For prices: `POST`, `PUT` and `DELETE` on `api/prices`. For products: `POST` and `PUT` on `api/product`, pictures included (see below). Deleting products and categories and restoring products: see "Deleting and restoring". Moving many products and uploading a price sheet: see "Many at once". Everything else a Helper could write is refused, `403` `HELPER_NEEDS_APPROVAL`: among others `api/prices/assign-rate` and `api/prices/rate` (dollar rates), a price's `categoryId`, `dollarRateId` or `markChecked` on `PUT api/prices`, banners, the recommended list, the listing order, brand order and brand delete, colors and order statuses. `api/product/bulk` (the product sheet) stays Superuser only.

- A new thing has a placeholder id, `new-<uuid>`, until it is approved. Its author can use it in follow-up requests like a real id: as `predecessorId` or `newPredecessorId`, or to edit the waiting thing itself (`PUT api/category?categoryId=new-…`, `PUT api/brand`, `setParent`, `setPopular`). An edit of a waiting thing is folded into its creation, so `placeholderIds` carries the same id again. A placeholder stays usable after approval and then means the real id. Another Helper's placeholder is not found.
- A new price (`POST api/prices`) takes `name`, `price`, `priceInTmt`, `displayPriceTmt`, `salePriceTmt`, `categoryId`, `productId` and `dollarRateId`; any other key is refused. `categoryId` and `productId` may be the author's own placeholders. Manat that only follows from the dollars at the chosen rate is worked out again at approval. A name equal to a live or waiting price's is refused.
- A new product (`POST api/product`, the admin form) can carry pictures (see "Product pictures"): `isRecommended: true`, a non-empty `deleteImageUrls` or an unknown field gets the 403 `HELPER_NEEDS_APPROVAL` and nothing is stored. `categoryId`, `brandId` and the price ids in `price` and `tags` may be the author's own placeholders. The checks of a direct create run when suggested and when approved; two waiting new products can't share a slug or a price, and a waiting price meant for another waiting product (its `productId`) is refused as taken. It stays hidden until it has an image: its card warns so (`approvalWarningNoImage`) while no picture suggestion waits under it.
- A waiting new price takes `PUT api/prices` (alone or among live rows): `name`, the amounts, `salePriceTmt`, `categoryId`, `dollarRateId`, `productId` and `isOutOfStock` are folded into its creation; approval creates it with that stock state, and its product's stock follows as for any price. `DELETE api/prices?id=new-…` withdraws it (`200`, `data.replaced`), and is refused with `409` while other waiting changes use it.
- A waiting new product takes `PUT api/product?productId=new-…`, folded into its creation (pictures are a suggestion of their own, see "Product pictures"). Exception: a `price` or `tags` naming a price that itself waits for this product (its `productId`) would make each need the other, so it is stored as a `product.edit` of the placeholder, approved after both. Setting `productId` on a price the new product already owns changes nothing: approving the product connects them.
- Live things take waiting ones too: a product's `price`, `tags`, category and brand, and a price's `productId`.
- Dependencies are added on the server: a change naming a placeholder waits for that creation and can't be approved before it.
- A new category can be reordered (`reorderSibling`) only after approval (400 until then).
- A new or still waiting category can have a picture, see "Category picture" below.
- A name already taken, live or by a waiting creation, is refused (`SUGGESTION_INVALID` or `SUGGESTION_HELD`).

### Many at once

`POST api/product/move` (JSON `productIds`, 1-50, and `categoryId`) moves products into one category. Admin and Superuser move them at once: `200`, `data.results` with one `{ id, name, result, reason? }` per product (`result`: `moved`, `unchanged`, `notFound` or `refused`; `name` is the raw multi-locale string), or `404` `Category not found` and nothing moved. A Helper's becomes one `product.edit` category suggestion per product, all in one group, so wrong ones can be left out at approval (`202`). All or nothing: a product another Helper is moving (`SUGGESTION_HELD`), an unknown product (`404`) or category (`SUGGESTION_INVALID`) stores none. Products already there are left out. The category and the products may be the Helper's own waiting ones.

A Helper's `POST api/prices/bulk` (the price sheet) previews like an admin's (`dryRun: true`). Applying it (`dryRun: false`) makes the same checks and then one `price.edit` suggestion per changed price, all in one group (`202`), saving nothing. Manat left to the formula is worked out at approval; a typed manat figure is kept. More than the 300 waiting changes a Helper may have: `429` `SUGGESTION_LIMIT`, nothing stored.

`api/approvals/bulk` takes 20 ids at a time, so larger sets are approved in several calls.

### Deleting and restoring

`DELETE api/product?productId=` and `DELETE api/category?categoryId=` delete at once for Admin and Superuser. A Helper's becomes a `product.delete` or `category.delete` suggestion (`202`), and nothing changes until it is approved. Customers and guests get 401.

- A thing that does not exist or is already deleted: 404.
- The Helper's own new product or category that still waits is withdrawn instead (`200`, `data.replaced`), its own waiting picture with it. While other waiting changes depend on it (a price, something inside the category): `409` `SUGGESTION_BLOCKED`.
- Refused with `409` `SUGGESTION_BLOCKED` while other changes wait on the thing or inside it. While a delete waits, new changes to the thing or anything inside it are refused the same way.
- An active banner leading to it: `400` `SUGGESTION_INVALID`, message `productHasActiveBanner` or `categoryHasActiveBanner` (an admin's direct delete answers 409).
- A category suggestion whose contents changed since it was made is outdated, and approval deletes nothing.

`POST api/product/restore` (JSON `productId`, optional `categoryId` and `brandId`) brings a deleted product back. A left out or empty id means the one the product had, so `categoryId` is required when that category is deleted and `brandId` when the product has no brand. Admin and Superuser restore at once (`200`); a Helper's becomes a `product.restore` suggestion (`202`). Customers and guests get 401.

Refusals carry these `message`s (a Helper's also has `code: SUGGESTION_INVALID`): `Product not found` (404), `productNotDeleted` (409, it is already live), `Category not found` (404), `brandRequired` or `brandNotFound` (400). Another Helper's waiting restore of the product: `409` `SUGGESTION_HELD`, `data.holderName`; a waiting delete of the target category: `409` `SUGGESTION_BLOCKED`.

`GET api/product/deleted?page=` (Admin, Superuser and Helper) lists deleted products, newest first, 20 a page: `data` is `{ products, total, page, hasMore }`. A product has `id`, `name` (the raw multi-locale string), `imgUrl`, `deletedAt`, `category` (`id`, `path` of raw names from the top, `deleted`: another one must be chosen), `brand` (`id`, `name`, or null: one must be chosen) and `waitingRestore` (`suggestionId`, `authorId` (null once that user is deleted for good), `authorName`, or null). Types: `DeletedProductList` in `src/pages/api/product/deleted.page.ts`.

### Product pictures

A Helper's `PUT api/product?productId=` takes the same multipart fields as an admin's: `deleteImageUrls` (JSON list), `imageUrls` (JSON list of pasted links), files `imageUrl<N>` (10 MB together) and `imageOrder` (JSON list of stored values and `file:<N>`). They become one `product.images` suggestion per product, holding the whole wanted list: stored paths, links and `waiting:` refs. It is stored together with the changes of the other fields, all or nothing.

- The form is applied to the Helper's own waiting list if there is one, else to the live one.
- A screen showing the **live** pictures sends nothing extra. A form that would not change the live list then leaves a waiting list alone, so saving text can't undo it.
- A screen showing the **waiting** pictures must add `imagesBase=<id of that suggestion>`, so that reordering back or removing an added picture counts. If it is no longer the Helper's waiting suggestion for this product: `409` `SUGGESTION_BLOCKED`, nothing stored, reload. Admins' saves ignore the field.
- Stored values are the `key` of each picture (below). Only `http(s)` links may be new; any other unknown value is refused (`SUGGESTION_INVALID`, "Picture not found"). Links are never fetched.
- A list equal to the live one withdraws the waiting suggestion (listed in `replaced`; with nothing else to suggest the answer is `400` `SUGGESTION_NOTHING_CHANGED`).
- To show the waiting pictures: `GET api/approvals/item?itemType=product&id=<productId>`, the card with `action: "product.images"`; its `id` is the `imagesBase` and `pictures.after` is the list, in order. Fetch `needsAuth` urls as a blob with the token.
- Refusals keep nothing, uploads included: another Helper's waiting pictures (`SUGGESTION_HELD`, `data.holderName`), a bad file (`SUGGESTION_INVALID`), a full waiting area (`SUGGESTION_IMAGES_FULL`), the limit (`SUGGESTION_LIMIT`).
- If an admin changes the live pictures, the suggestion is outdated and the next save starts from the live list.
- Deleting a file directly (`DELETE api/localImage`) stays refused for a Helper.

A **new** product's pictures are sent with `POST api/product` (files, `imageUrls`, `imageOrder`), and a **still waiting** one's with `PUT api/product?productId=new-…`, together with the other fields.

- They are one `product.images` suggestion with the placeholder as `itemId`, waiting for the `product.create` one. A `POST` with pictures answers two `suggestionIds` (the product first) and one `placeholderIds`; all or nothing.
- Approve in order (`bulk` does it). The product appears hidden until the second card is approved. Rejecting or withdrawing the product closes the pictures too, and the uploads are removed by the clean-up.
- To show them: `GET api/approvals/item?itemType=product&id=new-…`, the card with `action: "product.images"`; its `group` is the new product's, `pictures.before` is empty, `pictures.after` is the list in order.
- A screen showing the waiting pictures sends `imagesBase`, then adds, drops (`deleteImageUrls` with their `key`s) and orders (`imageOrder`) as above. Removing the last one withdraws the picture suggestion (listed in `replaced`; with nothing else changed the answer is `400` `SUGGESTION_NOTHING_CHANGED`).
- Once the product is approved, a still waiting picture suggestion belongs to the real product id and is used as above.

### Category picture

A Helper's `PUT api/category?categoryId=` takes what the admin dialog sends: a file `imageUrl` (10 MB), or a field `imageUrl` that is a pasted `http(s)` link (set), empty (remove) or the live value (nothing). No `imageUrl` keeps it; a file wins over the field. The result is one `category.images` suggestion per category, `[]` or one stored value, stored together with the name, parent and popular changes of the same save, all or nothing. Approval applies it like an admin's save: the replaced file is deleted unless another category uses it, and the shop pages are refreshed.

- Replacing, `imagesBase=<id of that suggestion>`, withdrawal and refusals work as for product pictures above. A dialog showing the waiting picture sends `imagesBase` and no `imageUrl` unless the Helper changes it.
- To show the waiting picture: `GET api/approvals/item?itemType=category&id=<categoryId>`, the card with `action: "category.images"`; `pictures.after` is empty (removal) or the one picture, fetched with the token as a blob when `needsAuth`.
- A file under any other name, or a second one, gets the 403 `HELPER_NEEDS_APPROVAL`.

A **new** category's picture is sent with `POST api/category` (file `imageUrl` or a pasted link in that field, as above), and a **still waiting** one's with `PUT api/category?categoryId=new-…`, together with name, parent and popular.

- It is stored as its own `category.images` suggestion with the placeholder as `itemId`, waiting for the `category.create` one. A `POST` with a picture answers two `suggestionIds` (the category first) and one `placeholderIds`; all or nothing.
- Approve in order (`bulk` does it). The category appears without a picture until the second card is approved. Rejecting or withdrawing the category closes the picture too, and the upload is removed by the clean-up.
- To show it: `GET api/approvals/item?itemType=category&id=new-…`, the card with `action: "category.images"`; its `group` is the new category's, `pictures.before` is empty.
- Replacing and `imagesBase` work as above. To remove it send `imagesBase` and an empty `imageUrl`: the picture suggestion is withdrawn (listed in `replaced`; with nothing else changed the answer is `400` `SUGGESTION_NOTHING_CHANGED`). Without `imagesBase` an empty `imageUrl` changes nothing.

### Reading and deciding

Reading: signed-in Helper, Admin or Superuser (by the grade in the database); everyone else gets 401. Admins see everything, a Helper only their own. Response types: `src/lib/suggestions/apiTypes.ts` (browser-safe; it also explains which strings are i18n keys).

| Path                   | Query                                                                                                 | Answers                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api/approvals`        | `tab=waiting\|outdated\|history`, `kind=product\|price\|category\|brand`, `author=<userId>`, `cursor` | `ApprovalList`: about 20 cards, ordered by the kind of thing (category, brand, price, product), then by time. All cards of one thing (`group.key`) come together and are never split between pages, so a page can be longer; `kind` keeps the things with at least one such card, whole. `history` is plain: exactly 20, not kept together; the first page also has the tab counts and the authors for the filter |
| `api/approvals/counts` |                                                                                                       | `ApprovalCounts`, for the red badge and the Overview box                                                                                                                                                                                                                                                                                                                                                          |
| `api/approvals/item`   | `itemType`, `id` (optional, comma separated)                                                          | `ApprovalItemList`: the waiting cards for one edit screen; `product` includes its prices                                                                                                                                                                                                                                                                                                                          |

The `outdated` tab also holds failed cards until they are dismissed. The list (first page) and `item` first bring waiting cards up to date (expired, stuck, outdated). The batch job `suggestions-cleanup` also expires and fails stuck cards hourly, and deletes history 13 months after it was decided.

Deciding (POST, Admin and Superuser only; a Helper gets 403 `HELPER_NEEDS_APPROVAL`):

| Path                    | Body                                                                                        | Does                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `api/approvals/approve` | `id`, `confirmed?`                                                                          | Makes the change live. `CONFIRM_REQUIRED` (big price jump) until `confirmed: true`                                                  |
| `api/approvals/reject`  | `id`, `preset?`, `reason?`, `withChildren?`                                                 | Rejects. `HAS_WAITING_CHILDREN` until `withChildren: true`, see below                                                               |
| `api/approvals/dismiss` | `id`                                                                                        | Clears an outdated or failed card                                                                                                   |
| `api/approvals/bulk`    | `ids` (1-20), `action=approve\|reject`, `preset?`, `reason?`, `withChildren?`, `confirmed?` | `ApprovalBulkData`: one result per id. Deletions and big price jumps stay waiting (`ONE_BY_ONE`) unless `confirmed` lists their ids |

A card (`ApprovalCard`) lists the cards it waits for in `parentIds`, and its `group` is the topmost new thing it needs, so a new category and what goes into it show together. Rejecting a card others depend on answers `HAS_WAITING_CHILDREN` with `data.waitingChildren` (how many, all levels) and `data.dependents` (those cards, parents first). `bulk` approves parents before their children whatever the order of `ids`, at most 20 at a time; a child whose parent is not approved gets `PARENT_NOT_APPROVED`.

A card about pictures also has `pictures`: `before`, `after` and, when outdated, `live`, each in picture order (`ApprovalPicture`: `key`, `url`, `needsAuth`, `change` = `kept`/`added`/`removed`/`moved`, `main`). `key` is the stored value, to send back in requests. `url` is null when the file may be gone (a decided card's waiting pictures, removed pictures; an approved card holds the stored paths instead of the `waiting:` refs, so its pictures show while the product has them); with `needsAuth` it is the `api/approvals/image` preview, fetched with the token as a blob.

A refusal has a `code` (`ApprovalCode`); any answer about an existing card carries it as `data.card`. `FAILED` (500) means the change may be half done and is not retried.

`POST api/approvals/own` (`id`, `action=withdraw|correct`, `newValue?`) is the one approvals write a Helper may make: the author's own waiting card only, anyone else's is `NOT_FOUND`. `correct` needs `newValue`, shaped like the card's `wantedValue`; deletions and category order cannot be corrected.
