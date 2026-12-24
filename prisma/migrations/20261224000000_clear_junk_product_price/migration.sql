-- A product save used to write the served "{value}" suffix back into the price,
-- giving "null{undefined}" for a product without one. Strip the suffix; what is
-- left is a price reference, a hand-typed amount, or no price at all.
UPDATE "Product"
SET "price" = NULLIF(NULLIF(regexp_replace("price", '(\{[^{}]*\})+$', ''), 'null'), ''),
    "cachedPrice" = CASE
      WHEN regexp_replace("price", '(\{[^{}]*\})+$', '') ~ '^[0-9]+(\.[0-9]+)?$'
        THEN regexp_replace("price", '(\{[^{}]*\})+$', '')::double precision
      ELSE "cachedPrice"
    END
WHERE "price" ~ '\{[^{}]*\}$';
