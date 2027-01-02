# MCP server (AI apps)

`/api/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server. It lets shop staff work on the catalog from an AI app such as ChatGPT: generate an image in the chat and put it on a product, create products, prices and categories, and edit names, descriptions and prices, without leaving the chat.

Only **admins and superusers** can connect. The role is read from the database on every request, so demoting an account to a regular user, or deleting it, cuts its AI apps off on their next call. Connections are seen and ended on the **Connected AI apps** page (below).

## Tools

Tools that only read are open to every connection. Each kind of change has its own scope, and a connection gets only the scopes the admin ticked when approving it (see [Scopes](#scopes)). A tool whose scope wasn't granted isn't listed, and calling it anyway answers with an error naming the scope.

| Tool                           | Scope                          | What it does                                                                                                                            |
| ------------------------------ | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `search_products`              | none                           | Finds products by name, brand or category. Includes out-of-stock and imageless products.                                                |
| `list_products_without_images` | none                           | Products with no images (the shop hides them), newest first, with a total and paging                                                    |
| `get_product`                  | none                           | Name and description in every language, category path, brand, main price and the prices it owns                                         |
| `get_product_images`           | none                           | Lists a product's images in order, with 600px previews read from disk                                                                   |
| `list_categories`              | none                           | Every category with its parent and path ("Phones > Apple")                                                                              |
| `list_brands`                  | none                           | Every brand                                                                                                                             |
| `search_prices`                | none                           | Price rows by name or amount, a product's own prices, or the unowned ones                                                               |
| `list_dollar_rates`            | none                           | The TMT rates prices are converted with                                                                                                 |
| `get_category`                 | none                           | Names in every language, path, subcategories in order, product count, popular flag, and an image preview read from disk                 |
| `list_deleted_products`        | none                           | Deleted products, latest first, with whether their category is gone too                                                                 |
| `list_recent_changes`          | none                           | Catalog entries of the activity log (never orders, which can hold a customer's reason), newest first: by default only `via: "mcp"` ones |
| `add_product_image`            | `catalog.images`               | Downloads an image from the chat and adds it at a position (1 = main image)                                                             |
| `reorder_product_images`       | `catalog.images`               | Takes the full list of current image keys in the new order, and nothing else                                                            |
| `remove_product_image`         | `catalog.images`               | Takes an image off the product and deletes its files. Refuses the last image                                                            |
| `replace_product_image`        | `catalog.images`               | Swaps one image for an image from the chat, at the same position. Deletes the old files                                                 |
| `create_product`               | `catalog.products.create`      | Name (English required), category, brand, optional description and main price. Starts without images                                    |
| `update_product`               | `catalog.products.edit`        | Name languages, brand, main price (`basePriceId`, null clears). The slug stays as it was                                                |
| `update_product_description`   | `catalog.products.description` | Writes or changes description languages                                                                                                 |
| `change_product_category`      | `catalog.products.category`    | Moves a product to another category                                                                                                     |
| `create_price`                 | `catalog.prices.create`        | A price row from a dollar amount, manat worked out at its rate (the default unless given). Optionally owned by a product                |
| `update_price`                 | `catalog.prices.edit`          | Name, dollar amount (manat recomputed at the price's rate), shown price, sale price (null ends it), stock                               |
| `delete_price`                 | `catalog.prices.delete`        | Deletes a price row and reports the products that used it. An id already gone is not an error                                           |
| `create_category`              | `catalog.categories.create`    | A top-level category                                                                                                                    |
| `add_subcategory`              | `catalog.subcategories.create` | A category inside another                                                                                                               |
| `rename_category`              | `catalog.categories.rename`    | Changes name languages; the slug stays as it was                                                                                        |
| `move_category`                | `catalog.categories.move`      | New parent, or the top level with null. Goes last among its new siblings; refuses a move inside itself                                  |
| `reorder_categories`           | `catalog.categories.move`      | Takes every category under one parent (or the top level) once, in the new order, and nothing else                                       |
| `set_category_popular`         | `catalog.categories.popular`   | The popular flag; at most 7 top-level categories, as in the admin                                                                       |
| `set_category_image`           | `catalog.categories.images`    | Downloads an image from the chat, stores it as a WebP at most 720px wide, and deletes the old file                                      |
| `remove_category_image`        | `catalog.categories.images`    | Clears the image and deletes its file, unless another category uses it                                                                  |
| `delete_category`              | `catalog.categories.delete`    | Two steps: a preview with a `confirmCode`, then the soft delete of the subtree and its products (see below)                             |
| `set_product_stock`            | `catalog.products.stock`       | In or out of stock, cascading to every price the product owns, like the admin form                                                      |
| `move_products_to_category`    | `catalog.products.category`    | Up to 50 products, one save each, with a result per product                                                                             |
| `delete_product`               | `catalog.products.delete`      | Two steps, like `delete_category`. Soft delete; cart lines go                                                                           |
| `restore_product`              | `catalog.products.delete`      | Undeletes, optionally into another category or brand when its own is gone; restarts the out-of-stock clock                              |
| `create_brand`                 | `catalog.brands.create`        | A brand, last in the brand filter                                                                                                       |
| `rename_brand`                 | `catalog.brands.rename`        | Renames a brand; refuses a name another brand has                                                                                       |

Deleting takes two calls. The first deletes nothing and answers with what would go (for a category: its subcategories and products, and whether an active promo banner blocks it) and a `confirmCode`; the AI is told to show that to the user and call again with the code only after they confirm in the chat. The code is a hash of what the delete would take (for a product, of its id and `updatedAt`), not a secret: if anything joined, left or changed in between, the second call deletes nothing and answers with the new preview and code. The category and product deletes go through the same functions as the admin panel (`deleteCategoryTree` in `categoryWrites.ts`, `deleteProduct` in `productWrites.ts`). A restored product that is still out of stock gets a fresh `outOfStockAt`, or the nightly job that retires products after a year out of stock would delete it again the next morning.

Names and descriptions are passed per language (`en`, `ru`, `tk`, `tr`, `ch`, where `ch` is the Chärjew dialect, not Chinese). An edit changes only the languages it names, and must name at least one. One given as an empty string is removed, except English on a name, which the page address is made from. They are stored as the same JSON locale map the admin form writes. An old name stored as plain text, which every language shows, reads as that text in all five, so editing one language leaves the others showing what they did. An edit that would leave everything as it is answers "Nothing to change" and writes nothing (no activity entry, no revalidation).

Amounts (`priceUsd`, `shownPriceTmt`, `salePriceTmt`) are rounded to cents and stored as plain decimal text, at least 0.01. A new `priceUsd` recomputes the shown price too, as the admin price list does; if the old shown price had been set by hand, the answer says so, and `shownPriceTmt` sets one by hand again. A new amount that would put the shown price at or under a running sale is refused until the call also passes `salePriceTmt` (a lower sale, or null to end it): `/api/prices` keeps such a sale stored but stops showing it, which the AI would otherwise report as saved.

A server fault in a tool that changes the site doesn't claim "nothing was changed": it may have come after the change landed, so the AI is told to look before trying again. A fault reading the result back after a saved change says the change was saved.

The product, price and category tools run the same code as the admin panel: `src/lib/productWrites.ts`, `src/lib/priceWrites.ts` and `src/lib/categoryWrites.ts` (create and edit), which `/api/product`, `/api/prices` and `/api/category` call too. So the same checks apply (unique slug, brand required, a price belongs to at most one product, a sale below the shown price), and the same follow-up runs: price ownership, out-of-stock sync, brand counts, the activity log and page revalidation. A refusal comes back as a tool error saying what to do instead. The storefront shows a product's main price through `Product.price`, so a price made with `create_price` for a product shows once it is set with `update_product` (or passed to `create_product`).

Every change is written to the activity log with `via: "mcp"` in its details, and the product's pages are revalidated. A removed or replaced image's original and both compressed copies are deleted, so its `/media` link stops working, unless another product (a soft-deleted one included, since it can be restored) still lists a file of the same name: `/media` serves the compressed copies by file name alone, so the name is what counts, whatever directory a stored path names. The admin product form follows the same rule, and deletes a removed image's files only once the save has gone through. There is no undo; the nightly image backup is the only copy. Images are named by their file name (their "key"); the AI never sees server paths. Each result carries its data twice, as `structuredContent` and as JSON text, so a client on a protocol version before structured content (2025-03-26 and older), or one that only shows the model text, still gets the ids and keys the other tools need.

Images come in through ChatGPT's `openai/fileParams`: ChatGPT hands the tool a short-lived link to its own file storage, and the server downloads it. The download is limited to `https://oaisdmntpr*.blob.core.windows.net` (ChatGPT's Azure storage, which the VM can reach), with no redirects, a 60 s timeout (the VM's link is slow, so a 10 MB image can take a while) and a 10 MB cap. The bytes must be JPEG, PNG or WebP by content, at least 100px a side and at most 25 MP (about 100 MB decoded). They are decoded and re-encoded with sharp before anything is written, which drops metadata and anything that isn't pixels. At most two images are decoded at once; further calls wait their turn, so a burst of uploads can't run the 4 GB VM out of memory.

Some ChatGPT accounts (seen for European ones) get links on `https://sdmntpr*.oaiusercontent.com` instead, and other developers report links on `https://chatgpt.com`; both are allowed under the same rules. They are tried, but in December 2026 the VM couldn't connect to the oaiusercontent.com hosts from Turkmenistan; when the connection to either fails, the tool answers that the image has to be added in the admin panel, and logs a `console.warn` (not sent to Slack at the default `SLACK_LOG_LEVEL`). A link on any other host is refused and logged with `console.error`, which reaches Slack. If ChatGPT ever moves its storage, image uploads fail with that alert; add the new host to `ALLOWED_HOST` in `src/lib/mcp/imageDownload.ts`.

Claude and Gemini connect too (see [Connecting Claude](#connecting-claude) and [Connecting Gemini](#connecting-gemini)) but don't hand files to tools: Claude's custom connectors can't transfer files, and Google documents no way for Gemini to. So they get every tool except the three that take an image (`add_product_image`, `replace_product_image`, `set_category_image`), as far as their grant allows. Which app a client is (`chatgpt`, `claude`, `gemini` or `other`) is stored in its `MCP_CLIENTS` entry as `app`, never read from its callback host at request time. `yarn mcp:create-client-*` fills it from the callback host (chatgpt.com, claude.ai, oauth-redirect(-sandbox).googleusercontent.com); pass `--app` for any other host. An entry without `app` is invalid, and an invalid `MCP_CLIENTS` lets no client connect.

## Scopes

| Scope                          | Consent page wording                          |
| ------------------------------ | --------------------------------------------- |
| `catalog.images`               | Product images: add, replace, reorder, remove |
| `catalog.products.create`      | Create products                               |
| `catalog.products.edit`        | Edit products: name, brand and main price     |
| `catalog.products.description` | Write and edit product descriptions           |
| `catalog.products.category`    | Move products to another category             |
| `catalog.prices.create`        | Create prices                                 |
| `catalog.prices.edit`          | Edit prices: amount, sale price and stock     |
| `catalog.prices.delete`        | Delete prices (can't be undone)               |
| `catalog.categories.create`    | Create top-level categories                   |
| `catalog.subcategories.create` | Add subcategories                             |
| `catalog.categories.rename`    | Rename categories                             |
| `catalog.categories.move`      | Move and reorder categories                   |
| `catalog.categories.popular`   | Mark categories popular                       |
| `catalog.categories.images`    | Category images: set, replace and remove      |
| `catalog.categories.delete`    | Delete categories with everything in them     |
| `catalog.products.stock`       | Mark products in stock or out of stock        |
| `catalog.products.delete`      | Delete and restore products                   |
| `catalog.brands.create`        | Create brands                                 |
| `catalog.brands.rename`        | Rename brands                                 |

The metadata lists them all (`scopes_supported`), and so does the 401 challenge, so an AI app asks for every one. The consent page shows a checkbox for each scope the app asked for (every scope when it named none). Only `catalog.images` starts ticked, and **Allow** needs at least one. The approve route takes the ticked ones as `granted_scope` and refuses an empty selection, or one the app didn't ask for, with a 400 back to the page. An approval with no `granted_scope` at all came from a consent page loaded before the checkboxes existed and left open across the deploy; it goes back to the app as `invalid_scope`, so the admin can start over on the current page. An app that asks for an unknown scope gets `invalid_scope` at its callback. The granted scopes are sealed into the code and stored on the grant (`McpGrant.scope`, space-separated). The token response's `scope` repeats them, and the **Connected AI apps** page lists them for each connection.

Connections made before there were other scopes hold only `catalog.images`. An admin changes what a connection may do on the **Connected AI apps** page (**Permissions**, the same checkboxes, at least one), without the app connecting again: every request reads the grant's scope, so the change holds from the app's next request. A tool newly allowed shows in the app's tool list from its next `tools/list`, which ChatGPT and Claude fetch when a chat starts, so a chat already open may need starting again. A tool taken away is refused at once, open chat or not. The token response at approval names what was granted then, and a refresh names the grant's scope as it is now; nothing reads either back. Any known scope may be ticked here, not only the ones the app asked for when it connected: the grant doesn't record those, and widening the old `catalog.images`-only connections is what this is for. The list lives in `MCP_SCOPES` (`src/lib/mcp/config.ts`), and each tool names the one it needs in its `scope` field (`src/lib/mcp/tools.ts`, `catalogTools.ts`, `categoryTools.ts`, `productAdminTools.ts`, `brandTools.ts`, `activityTools.ts`). A grant's stored scope is read through that list, so a scope taken out of it stops granting anything at once.

## Authentication

OAuth 2.1, as the MCP spec requires. The app is its own authorization server:

- Discovery: `/.well-known/oauth-protected-resource/api/mcp` and `/.well-known/oauth-authorization-server` (rewrites in `next.config.mjs` to `src/pages/api/mcp/well-known/`).
- Clients: listed in `MCP_CLIENTS` in `.env`, a JSON array that `yarn mcp:create-client-prod` prints (see [Connecting ChatGPT](#connecting-chatgpt)). Each has a secret that the token endpoint requires; only its SHA-256 is in `.env`. Its redirect URIs must be https on `MCP_ALLOWED_REDIRECT_HOSTS` (default `chatgpt.com`, `claude.ai` and `oauth-redirect.googleusercontent.com`), all for one app unless `--app` is given. There can be at most 20 clients: the script refuses to print a list the server wouldn't load. The script refuses to run without its env file (`.env.local` or `.env`), since an unloaded `MCP_CLIENTS` would make it print a line that drops every existing client. Taking a client out of the list and restarting cuts off its connections.
- No dynamic client registration. The metadata names `/api/mcp/oauth/register` only because Gemini won't connect without one listed; it refuses every request and registers nothing. The redirect check can't tell your ChatGPT account from anyone else's, so with open registration a stranger could add xmobile as a connector in their own ChatGPT, name it "ChatGPT", and send an admin the consent link; one click on **Allow** would give their chat write access. The client secret is what their connector lacks.
- Consent: `/oauth/authorize`, a page that uses the normal xmobile login, where the admin ticks the scopes the app gets (see [Scopes](#scopes)). Neither it nor `/user/signin`, which sends a signed-in user on to it with a full page load, can be framed (`next.config.mjs` and the page set `X-Frame-Options` and `frame-ancestors`). The approval goes through `/api/mcp/oauth/approve` with the admin's or superuser's session token; cancelling goes through it too and needs a signed-in user, so nobody can have the server sign an `access_denied` for someone else's request.
- Tokens: `/api/mcp/oauth/token`. PKCE S256 is required. Access tokens last 15 minutes, refresh tokens 30 days and rotate on every use, and a connection ends 90 days after approval. The VM's link drops responses, and clients repeat requests (a retry after a lost answer, possibly after a backoff, or two calls racing). So within 5 minutes, the refresh token from before a rotation, or an authorization code traded again with the same PKCE verifier and client secret, gets the pair the connection holds now. The previous refresh token also gets it later, as long as that pair's access token has never been used (`McpGrant.accessUsedAt` is still empty): a client whose answer was lost, and who retries only on its next tool call, holds just the old token. Nothing is replaced, so whichever answer the client keeps works. Anything else ends the connection: the previous refresh token once the new pair is in use and the 5 minutes are over, any older one, or a code replayed without those conditions. An access token replaced by a refresh keeps working for those same 5 minutes (or until it would have run out, if sooner), so calls already on their way with it don't fail. A longer window would give a stolen previous refresh token longer to be used unnoticed. Gemini is the exception to rotation: Google's guide says a server "must avoid rotating the Refresh Token", so a Gemini connection keeps the refresh token it got first and each refresh renews only the access token (the same one again within 5 minutes).

Tokens have an `xmcp_` prefix. A connection's token pair is an HMAC of its id and a generation (the access expiry of the pair it was issued in), under a key derived from `ACCESS_TOKEN_SECRET`, which is how a repeated request gets the same pair without it being stored. The grant row stores the refresh token's generation (`refreshGeneration`) and when the current access token was issued (`accessIssuedAt`), so changing the 15-minute access lifetime doesn't change how existing connections are checked. A refresh token also names its connection and generation, so a genuine older token coming back can be recognised and its connection ended without keeping every old hash. Only their SHA-256 hashes are stored, in the one table this needs, `McpGrant` (a row per connection). Authorization codes aren't stored: each carries the approval sealed with AES-256-GCM, under a key derived from `ACCESS_TOKEN_SECRET`, and `McpGrant.authCodeHash` being unique makes each code single-use. Changing `ACCESS_TOKEN_SECRET` voids codes issued in the last 2 minutes and every refresh token, so each AI app has to connect again once its access token runs out (at most 15 minutes).

## Turning it on

In the VM's `.env`:

```bash
MCP_ENABLED=true
MCP_PUBLIC_ORIGIN=https://xmobile.com.tm
```

Restart the app, then check that nginx passes the discovery paths through to Next (expect JSON, not a 403 or 404):

```bash
curl -s https://xmobile.com.tm/.well-known/oauth-authorization-server
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://xmobile.com.tm/api/mcp
```

The second one should print `401`.

## Connecting ChatGPT

1. In ChatGPT: **Settings → Apps & Connectors → Advanced → Developer mode** on, then **Create**.
2. URL `https://xmobile.com.tm/api/mcp`, authentication **OAuth**. Open the advanced OAuth settings and copy the callback URL ChatGPT shows there.
3. On the VM, create a client for it:

   ```bash
   yarn mcp:create-client-prod --name ChatGPT --redirect-uri '<callback URL from step 2>'
   ```

   It prints a client ID and secret, once, and a new `MCP_CLIENTS` line that keeps the clients already there.

4. Replace the `MCP_CLIENTS` line in `.env` with the printed one and restart the app.
5. Paste the client ID and secret into ChatGPT's OAuth fields, with token auth method `client_secret_basic`. If ChatGPT offers dynamic client registration instead, don't use it: this server refuses it.
6. ChatGPT opens the xmobile consent page. Sign in as an admin or superuser and press **Allow**.

If the consent page says the redirect_uri is not registered, ChatGPT is using a different callback URL than the one given in step 3. Create a new client with that URL. A lost secret also means a new client.

ChatGPT asks before running a tool that changes the site. Don't switch that off: a web page or file in the same chat could contain instructions that try to call the tools.

## Connecting Claude

Pro and Max: claude.ai → **Customize → Connectors → + Add → Add custom connector**. Team and Enterprise: an owner adds it under **Organization settings → Connectors → Add → Custom → Web**.

1. On the VM, create a client with Claude's callback URL:

   ```bash
   yarn mcp:create-client-prod --name Claude --redirect-uri https://claude.ai/api/mcp/auth_callback
   ```

   Replace the `MCP_CLIENTS` line in `.env` with the printed one and restart the app.

2. In Claude: name `xmobile`, URL `https://xmobile.com.tm/api/mcp` exactly (Claude checks it against the metadata), then **Continue**. Under **OAuth client**, choose **Use your own OAuth client** and enter the client ID and secret.
3. Claude opens the xmobile consent page. Sign in as an admin or superuser and press **Allow**.

Claude can't change a connector's OAuth settings after it is added: for a new ID or secret, remove the connector and add it again. Claude calls from `160.79.104.0/21`.

## Connecting Gemini

Google documents custom MCP servers in Gemini through **Gemini Apps Developer Mode** (gemini.google.com/devmode), which may need access requested first.

1. In Gemini: **Settings → Gemini Apps Developer Mode → + Create new**. MCP Server URL `https://xmobile.com.tm/api/mcp`. Open **Additional settings → Show more** (Manual Client Registration) and copy the redirect URI Gemini shows, `https://oauth-redirect.googleusercontent.com/r/<id>`.
2. On the VM, create a client with that URI:

   ```bash
   yarn mcp:create-client-prod --name Gemini --redirect-uri '<redirect URI from step 1>'
   ```

   Replace the `MCP_CLIENTS` line in `.env` with the printed one and restart the app. If Gemini's URI is on `oauth-redirect-sandbox.googleusercontent.com` instead, add that host to `MCP_ALLOWED_REDIRECT_HOSTS` first.

3. Back in Gemini, enter the client ID and secret, then sign in as an admin or superuser on the consent page and press **Allow**.

## Disconnecting

- On the site: **Account → Connected AI apps** (`/admin/ai-apps`) lists the connections not yet revoked or run out, with what each may do, a **Permissions** button to change that, a **Disconnect** button for each and **Disconnect all**. A superuser sees and ends everyone's; an admin only their own. Underneath it is `/api/mcp/grants` (staff token required, scoped the same way): `GET` lists (one whose user is no longer an admin or superuser, or whose client was taken out of `MCP_CLIENTS`, comes with `active: false` and an `inactiveReason`: it doesn't work, but promoting the user again or putting the client back revives it, so revoke it to end it), `DELETE ?grantId=<id>` ends one (someone else's id is a 404 for an admin), `DELETE ?all=true` ends all of them, and `PATCH ?grantId=<id>` with `{ "scopes": [...] }` (known scopes, at least one) changes what one may do. This works even with the server switched off.
- One AI app: take its entry out of `MCP_CLIENTS` and restart. Its connections stop working, and it can't connect again.
- Everything at once: set `MCP_ENABLED=false` and restart. Every MCP and OAuth route then answers 404.
