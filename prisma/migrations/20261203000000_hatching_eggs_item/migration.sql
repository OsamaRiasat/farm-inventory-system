-- Daily Report: Hatching Eggs go into stock too, as their own "Current Assets" item.
-- Safe on live data: inserts the item only if no item has that name yet (case / outer spaces ignored) and the
-- database already has its items (a fresh install gets it from the seed's items.json, No. 1974).
-- Daily Reports saved before this keep their stock as it was (no hatching-eggs movement is added for them).
INSERT INTO "Item" ("id", "number", "name", "nameUr", "aliases", "category", "unit", "isFeed", "active")
SELECT 'hatching-eggs', (SELECT coalesce(max("number"), 0) + 1 FROM "Item"), 'Hatching Eggs', 'ہیچنگ انڈے',
       ARRAY['hatching egg', 'hatching anday']::text[], 'Current Assets', 'QTY', false, true
WHERE NOT EXISTS (SELECT 1 FROM "Item" i WHERE lower(btrim(i."name")) = 'hatching eggs')
  AND NOT EXISTS (SELECT 1 FROM "Item" i WHERE i."id" = 'hatching-eggs')
  AND EXISTS (SELECT 1 FROM "Item");
