# Helper caveats

Known limits of the Helper role, where a change waits as a suggestion until an Admin approves it. Request-level rules are in [api.md](api.md).

## Helpers can't share unapproved things

A Helper sees and uses only their own waiting suggestions. One Helper can't pick another's new price, category or brand. So "one adds prices, another adds products and links them" needs an Admin in between:

1. Helper A adds the prices.
2. An Admin approves them.
3. Helper B adds the products and picks the prices.

**Decided (December 2026): leave it.** If Helpers are often stuck waiting, let them _use_, but not edit or withdraw, each other's new things. The hard part is that a suggestion depending on another is closed with it: a rejected or withdrawn price of Helper A must not take Helper B's product along. The server would also have to accept a dependency on another author's suggestion (`src/lib/suggestions/engine.ts`).

## A waiting price is missing from the product form

Even your own new price is offered only if:

- it has the product's category, or no category;
- it is not meant for another product.

## Changing a waiting suggestion

- A waiting new product is not in the Products list. It is under **My suggestions**.
- **Correct** is only on new things. A new product opens the product form.
- A new category, brand or price opens a small panel. It can't change a category's parent, popular flag or picture, or a price's manat amount, category, rate or stock. To change those, withdraw and add it again. Withdrawing also closes the changes that depend on it.
- Changes of existing things have no **Correct**: save again from the usual edit screen, or withdraw.

## Other limits

- Creating a price offers no product to attach it to. Link it from the product form.
- A thing another Helper's suggestion already holds can be refused (`SUGGESTION_HELD`).
- The recommended list can't be changed by a Helper.
- A suggestion expires after 14 days.
- A Helper can have at most 300 waiting changes.
