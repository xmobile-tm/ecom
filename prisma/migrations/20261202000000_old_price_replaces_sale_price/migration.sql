-- Replaces the sale price with an old price.
--
-- "oldPriceTmt" is the crossed-out price in manat; NULL means no sale. The
-- normal price columns now always hold the current (new) price. Active sales
-- are converted: the former regular price moves to "oldPriceTmt", and the sale
-- value becomes the normal price (manat columns, and USD "price" when the row
-- has a positive dollar rate).

-- AlterTable
ALTER TABLE "Prices" ADD COLUMN "oldPriceTmt" TEXT;

-- Start every row with its current price as the old price. Active sales are
-- overwritten with their real old price just below.
UPDATE "Prices" SET "oldPriceTmt" = "priceInTmt";

-- Convert active sales. A single UPDATE reads the old column values for every
-- SET expression, so the regular price is captured before it is overwritten.
UPDATE "Prices" AS p
SET
  "oldPriceTmt" = s.regular::text,
  "priceInTmt" = p."salePriceTmt",
  "displayPriceTmt" = p."salePriceTmt",
  "price" = CASE
    WHEN r."rate" IS NOT NULL AND r."rate" > 0
      THEN (p."salePriceTmt"::double precision / r."rate")::text
    ELSE p."price"
  END
FROM (
  SELECT
    x."id",
    x."dollarRateId",
    CASE
      WHEN x."displayPriceTmt" ~ '^[0-9]+(\.[0-9]+)?$' AND x."displayPriceTmt"::numeric > 0
        THEN x."displayPriceTmt"::numeric
      WHEN x."priceInTmt" ~ '^[0-9]+(\.[0-9]+)?$'
        THEN x."priceInTmt"::numeric
      ELSE NULL
    END AS regular
  FROM "Prices" AS x
) AS s
LEFT JOIN "DollarRate" AS r ON r."id" = COALESCE(
  s."dollarRateId",
  (
    SELECT d."id" FROM "DollarRate" AS d
    WHERE d."isDefault" = true AND d."currency" = 'TMT'
    ORDER BY d."id"
    LIMIT 1
  )
)
WHERE p."id" = s."id"
  AND p."salePriceTmt" ~ '^[0-9]+(\.[0-9]+)?$'
  AND p."salePriceTmt"::numeric > 0
  AND s.regular IS NOT NULL
  AND p."salePriceTmt"::numeric < s.regular;

-- AlterTable
ALTER TABLE "Prices" DROP COLUMN "salePriceTmt";

-- Refresh Product."cachedPrice" (display price, else priceInTmt; same rule as
-- scripts/backfill_prices.sql) for products linked to a converted price.
UPDATE "Product" AS p
SET "cachedPrice" = v.regular
FROM (
  SELECT
    n."id",
    CASE WHEN n.display > 0 THEN n.display ELSE n.exact END AS regular
  FROM (
    SELECT
      pr."id",
      CASE WHEN btrim(pr."priceInTmt") ~ '^[0-9]+(\.[0-9]+)?$'
        THEN btrim(pr."priceInTmt")::double precision END AS exact,
      CASE WHEN btrim(pr."displayPriceTmt") ~ '^[0-9]+(\.[0-9]+)?$'
        THEN btrim(pr."displayPriceTmt")::double precision END AS display
    FROM "Prices" AS pr
    WHERE pr."oldPriceTmt" IS NOT NULL
  ) AS n
) AS v
WHERE p."price" LIKE '[%]'
  AND v."id" = substring(p."price", 2, length(p."price") - 2)
  AND v.regular IS NOT NULL;
