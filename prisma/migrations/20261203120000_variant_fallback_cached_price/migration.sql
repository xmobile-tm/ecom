-- Products whose main price is missing but that have a priced variant get that
-- variant's price (cheapest, in-stock first) as "cachedPrice", which lists them
-- for shoppers again. The app keeps it in step from here on.
UPDATE "Product" AS p
SET "cachedPrice" = v.shown
FROM (
  SELECT DISTINCT ON (pr.id) pr.id AS pid, amount.shown
  FROM "Product" pr
  CROSS JOIN unnest(pr.tags) AS tag
  JOIN "Prices" row ON row.id::text = substring(tag FROM '\[([^]]+)\]')
  CROSS JOIN LATERAL (
    SELECT CASE
      WHEN COALESCE(NULLIF(trim(row."displayPriceTmt"), ''), row."priceInTmt") ~ '^[0-9]+(\.[0-9]+)?$'
      THEN COALESCE(NULLIF(trim(row."displayPriceTmt"), ''), row."priceInTmt")::double precision
    END AS shown
  ) AS amount
  WHERE amount.shown > 0
  ORDER BY pr.id, (row."outOfStockAt" IS NOT NULL), amount.shown
) AS v
WHERE p.id = v.pid
  AND p."deletedAt" IS NULL
  AND (p."cachedPrice" IS NULL OR p."cachedPrice" <= 0);
