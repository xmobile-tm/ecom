-- Names are now saved without spaces at either end (src/lib/trimName.ts). Clean
-- the rows saved before that. Nothing here may fail on odd data: a name that
-- cannot be cleaned safely is left exactly as it is.

-- The characters JavaScript's String.prototype.trim() removes.
CREATE FUNCTION pg_temp.trim_name(raw text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT btrim(raw, E' \t\n\x0B\f\r\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF')
$$;

-- Product and category names are usually a locale map in JSON: trim each
-- language and keep the key order. Anything else is trimmed as plain text.
CREATE FUNCTION pg_temp.trim_locale_name(raw text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  parsed json;
  rebuilt text;
  changed boolean;
  has_text boolean;
  en_blanked boolean;
BEGIN
  BEGIN
    parsed := raw::json;
  EXCEPTION WHEN OTHERS THEN
    parsed := NULL;
  END;

  IF parsed IS NULL OR json_typeof(parsed) <> 'object' THEN
    RETURN COALESCE(NULLIF(pg_temp.trim_name(raw), ''), raw);
  END IF;

  SELECT
    '{' || string_agg(
      to_json(e.key)::text || ':' || CASE
        WHEN pg_temp.trim_name(s.original) <> s.original
          THEN to_json(pg_temp.trim_name(s.original))::text
        ELSE e.value::text
      END,
      ',' ORDER BY e.position
    ) || '}',
    bool_or(pg_temp.trim_name(s.original) <> s.original),
    bool_or(pg_temp.trim_name(s.original) <> ''),
    bool_or(e.key = 'en' AND s.original <> '' AND pg_temp.trim_name(s.original) = '')
  INTO rebuilt, changed, has_text, en_blanked
  FROM json_each(parsed) WITH ORDINALITY AS e(key, value, position)
  CROSS JOIN LATERAL (
    SELECT CASE WHEN json_typeof(e.value) = 'string' THEN e.value #>> '{}' END AS original
  ) AS s;

  IF changed AND has_text AND NOT COALESCE(en_blanked, false) THEN
    RETURN rebuilt;
  END IF;
  RETURN raw;
EXCEPTION WHEN OTHERS THEN
  -- For example an escape Postgres cannot turn into text, such as \u0000.
  RETURN raw;
END
$$;

UPDATE "Product" SET "name" = pg_temp.trim_locale_name("name")
WHERE "name" <> pg_temp.trim_locale_name("name");

UPDATE "Category" SET "name" = pg_temp.trim_locale_name("name")
WHERE "name" <> pg_temp.trim_locale_name("name");

UPDATE "Prices" SET "name" = pg_temp.trim_name("name")
WHERE "name" <> pg_temp.trim_name("name") AND pg_temp.trim_name("name") <> '';

-- The names below are unique. A row is skipped when any other row, clean or
-- not, would end up with the same name: someone has to merge those by hand.
UPDATE "Brand" AS b SET "name" = pg_temp.trim_name(b."name")
WHERE b."name" <> pg_temp.trim_name(b."name")
  AND pg_temp.trim_name(b."name") <> ''
  AND NOT EXISTS (
    SELECT 1 FROM "Brand" AS o
    WHERE o."id" <> b."id"
      AND pg_temp.trim_name(o."name") = pg_temp.trim_name(b."name")
  );

-- Colors without a brand count as one group, as they do in the admin.
UPDATE "Color" AS c SET "name" = pg_temp.trim_name(c."name")
WHERE c."name" <> pg_temp.trim_name(c."name")
  AND pg_temp.trim_name(c."name") <> ''
  AND NOT EXISTS (
    SELECT 1 FROM "Color" AS o
    WHERE o."id" <> c."id"
      AND o."brandId" IS NOT DISTINCT FROM c."brandId"
      AND pg_temp.trim_name(o."name") = pg_temp.trim_name(c."name")
  );

UPDATE "DollarRate" AS d SET "name" = pg_temp.trim_name(d."name")
WHERE d."name" <> pg_temp.trim_name(d."name")
  AND pg_temp.trim_name(d."name") <> ''
  AND NOT EXISTS (
    SELECT 1 FROM "DollarRate" AS o
    WHERE o."id" <> d."id"
      AND o."currency" = d."currency"
      AND pg_temp.trim_name(o."name") = pg_temp.trim_name(d."name")
  );

DROP FUNCTION pg_temp.trim_locale_name(text);
DROP FUNCTION pg_temp.trim_name(text);
