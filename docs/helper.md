# Helpers

How the Helper role works. Request and response details are in [api.md](api.md#approvals-helper-changes-waiting).

## The role

`UserRole.HELPER` is a customer on the shop and sees the admin panel like an Admin, but is not staff (`src/lib/roles.ts`): a Helper's change is not made until an Admin or Superuser approves it. Until then nothing on the shop changes.

## What a Helper can suggest

| Thing      | Suggestions                                                     |
| ---------- | --------------------------------------------------------------- |
| Products   | add, edit, pictures, move to a category, stock, delete, restore |
| Prices     | add, edit (also by price sheet), delete                         |
| Categories | add, rename, move, reorder, popular flag, picture, delete       |
| Brands     | add, rename                                                     |

Every other admin change is refused (`HELPER_NEEDS_APPROVAL`): dollar rates, a price's category or rate, banners, the recommended list, listing and brand order, deleting brands, colors, order statuses. The product sheet is Superuser only.

## How a suggestion travels

1. The Helper saves from the usual admin screen. The server compares the form with the live values and stores only what differs, one suggestion per changed thing or field (`src/lib/suggestions/requests.ts`). The answer is `202 SENT_FOR_APPROVAL`.
2. It waits. The Helper sees it under **My suggestions** and in the yellow note on edit screens. Admins see all of them under **Approvals** (`/admin/approvals`).
3. An Admin approves it, which makes the change live, or rejects it, optionally with a reason. All suggestions about one thing (a product with its texts, pictures and prices) are one card with **Approve all**; the arrow next to it lets the Admin tick only some. A new price is shown with the product if only one product uses it. Deletions and big price jumps ask "Are you sure?" and can't be selected together with other things.
4. It can also end without a decision: withdrawn by the Helper, replaced by their newer change, expired after 14 days, or outdated because the live value changed meanwhile.

Admin Activity shows each decision as a reply that quotes the suggestion. An accepted one is the log entry of the change it made; a declined one is logged on its own (`src/lib/suggestions/declineActivity.ts`, action `DECLINE`) and counts as one of the admin's changes. A Helper's card there counts suggestions.

History is deleted 13 months after a decision. The `suggestions-cleanup` batch job expires old cards and removes unused pictures.

## New things that are still waiting

A new product, price, category or brand gets a temporary id, `new-<uuid>`. Its author can already use it: pick a new category or brand for a new product, pick a new price, and so on.

- A suggestion that uses a waiting thing depends on it and can't be approved first.
- Rejecting or withdrawing a thing also closes what depends on it.
- Editing a waiting thing updates its suggestion instead of adding another one.
- Waiting pictures are private: only Admins, Superusers and the uploader can see them.

## Changing a waiting suggestion

- **Withdraw** takes it back.
- **Correct** is only on new things. A new product opens the product form. A new category, brand or price opens a small panel.
- Changes of existing things are changed by saving again from the usual edit screen.

## Setup

- **Database:** apply the migrations (`helper_role`, `change_suggestions`, `suggestion_dependencies`, `suggestion_user_relations`, `drop_unneeded_suggestion_indexes`, `activity_decline`).
- **Batch runner:** `suggestions-cleanup` runs hourly. It reaches the VM with **Deploy Batch Runner**, not with Build and Deploy.
- **Waiting pictures:** kept in `WAITING_IMAGES_DIR`, about 500 MB at most. Unset, it is `waiting-images/` in the folder the process starts in, which is right for the VM. The app creates it.
  - The web app and the batch runner must use the same folder. To move it, set an absolute path in `.env` and restart both.
  - Never put it under `public/` or an image folder (those are public), and never share it between production and staging: the clean-up deletes files its own database does not name.
  - It is not backed up. If it is lost, the Helper uploads the pictures again.
- **nginx:** no change. It must not serve the waiting pictures.

More: [environment.md](environment.md#pictures-waiting-for-approval), [deployment.md](deployment.md#pictures-waiting-for-approval), [batch runner](../scripts/batch-runner/README.md).

## Where the code is

| Part                                     | Path                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------- |
| Gate on the admin API routes             | `src/pages/api/utils/helperGate.ts`                                           |
| Request to suggestions                   | `src/lib/suggestions/requests.ts`                                             |
| Storing, approving, rejecting            | `src/lib/suggestions/engine.ts`                                               |
| What each kind checks, applies and shows | `src/lib/suggestions/handlers/`                                               |
| Cards and who sees them                  | `src/lib/suggestions/view.ts`                                                 |
| Screens                                  | `src/pages/admin/approvals.page.tsx`, `src/pages/components/admin/approvals/` |

## Caveats

### Helpers can't share unapproved things

A Helper sees and uses only their own waiting suggestions. One Helper can't pick another's new price, category or brand. So "one adds prices, another adds products and links them" needs an Admin in between:

1. Helper A adds the prices.
2. An Admin approves them.
3. Helper B adds the products and picks the prices.

**Decided (December 2026): leave it.** If Helpers are often stuck waiting, let them _use_, but not edit or withdraw, each other's new things. The hard part is dependencies: a rejected or withdrawn price of Helper A must not take Helper B's product along. The engine would also have to accept a dependency on another author's suggestion.

### A waiting price is missing from the product form

Even your own new price is offered only if:

- it has the product's category, or no category;
- it is not meant for another product.

### Correcting

- A waiting new product is not in the Products list. It is under **My suggestions**.
- The small panel can't change a category's parent, popular flag or picture, or a price's manat amount, category, rate or stock. To change those, withdraw and add it again.

### Other limits

- Creating a price offers no product to attach it to. Link it from the product form.
- A thing another Helper's suggestion already holds can be refused (`SUGGESTION_HELD`).
- A Helper can have at most 300 waiting changes.
