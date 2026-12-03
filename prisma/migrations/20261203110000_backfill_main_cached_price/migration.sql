-- Listings now require a "cachedPrice" above 0. Fill the ones left empty on
-- products that do have a main price, so they are not hidden. Mirrors
-- baseCachedPriceFrom. Must run before the variant fallback migration, which
-- would otherwise give these products a variant's price.

-- 1. Main price points at a Prices row, as "[id]" or a bare id.
UPDATE "Product" AS p
SET "cachedPrice" = CASE
  WHEN v."outOfStockAt" IS NULL AND v.sale > 0 AND v.sale < v.regular
    THEN v.sale
  ELSE v.regular
END
FROM (
  SELECT
    n.id,
    n."outOfStockAt",
    n.sale,
    CASE WHEN n.display > 0 THEN n.display ELSE n.exact END AS regular
  FROM (
    SELECT
      pr.id,
      pr."outOfStockAt",
      CASE WHEN btrim(pr."priceInTmt") ~ '^[0-9]+(\.[0-9]+)?$'
        THEN btrim(pr."priceInTmt")::double precision END AS exact,
      CASE WHEN btrim(pr."displayPriceTmt") ~ '^[0-9]+(\.[0-9]+)?$'
        THEN btrim(pr."displayPriceTmt")::double precision END AS display,
      CASE WHEN btrim(pr."salePriceTmt") ~ '^[0-9]+(\.[0-9]+)?$'
        THEN btrim(pr."salePriceTmt")::double precision END AS sale
    FROM "Prices" pr
  ) AS n
) AS v
WHERE v.id = COALESCE(substring(p.price FROM '\[([^]]+)\]'), p.price)
  AND v.regular > 0
  AND p."deletedAt" IS NULL
  AND (p."cachedPrice" IS NULL OR p."cachedPrice" <= 0);

-- 2. Main price is a hand-typed amount.
UPDATE "Product"
SET "cachedPrice" = price::double precision
WHERE price ~ '^[0-9]+(\.[0-9]+)?$'
  AND "deletedAt" IS NULL
  AND ("cachedPrice" IS NULL OR "cachedPrice" <= 0);
