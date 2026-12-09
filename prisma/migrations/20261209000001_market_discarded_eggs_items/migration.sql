-- Daily Report: Market Eggs and Discarded Eggs go into stock too, each as its own "Current Assets" item
-- (like Hatching Eggs). Safe on live data: inserts an item only if no item has that name yet (case / outer
-- spaces ignored) and the database already has its items (a fresh install gets them from the seed's items.json,
-- No. 1975–1976). Daily Reports saved before this keep their stock as it was (nothing is back-filled).
INSERT INTO "Item" ("id", "number", "name", "nameUr", "aliases", "category", "unit", "isFeed", "active")
SELECT v.id,
       (SELECT coalesce(max("number"), 0) FROM "Item") + row_number() OVER (ORDER BY v.ord),
       v.name, v.name_ur, v.aliases, 'Current Assets', 'QTY', false, true
FROM (VALUES
  (1, 'market-eggs',    'Market Eggs',    'مارکیٹ انڈے', ARRAY['market egg', 'market anday']::text[]),
  (2, 'discarded-eggs', 'Discarded Eggs', 'ضائع انڈے',   ARRAY['discarded egg', 'discard eggs', 'broken eggs']::text[])
) AS v(ord, id, name, name_ur, aliases)
WHERE NOT EXISTS (SELECT 1 FROM "Item" i WHERE lower(btrim(i."name")) = lower(btrim(v.name)))
  AND NOT EXISTS (SELECT 1 FROM "Item" i WHERE i."id" = v.id)
  AND EXISTS (SELECT 1 FROM "Item");
