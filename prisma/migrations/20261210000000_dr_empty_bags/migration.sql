-- Daily Report: Empty Bags (the client's item No. 1034, "Empty Bags") is counted on the report and goes into stock.
-- Also removes the stray "Empty Bag" item (No. 1971 on live), only if nothing ever used it — same check as the
-- Admin's Delete (no movement, slip line, SIS return line, stock count line or old Feed All row); one audit row.

ALTER TABLE "Slip" ADD COLUMN IF NOT EXISTS "emptyBags" INTEGER;

-- The report's stock line looks the item up by name: stop here (nothing changed) if it isn't there on a database
-- that has its items. A fresh install runs migrations before the seed, so an empty Item table is fine.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Item")
     AND NOT EXISTS (SELECT 1 FROM "Item" WHERE lower(btrim("name")) = 'empty bags') THEN
    RAISE EXCEPTION 'Item "Empty Bags" (No. 1034) not found — the Daily Report needs it';
  END IF;
END $$;

BEGIN;

CREATE TEMP TABLE stray_item AS
SELECT i.* FROM "Item" i
WHERE i."number" = 1971 AND lower(btrim(i."name")) = 'empty bag'
  AND NOT EXISTS (SELECT 1 FROM "Movement" m WHERE m."itemId" = i.id)
  AND NOT EXISTS (SELECT 1 FROM "SlipLine" l WHERE l."itemId" = i.id)
  AND NOT EXISTS (SELECT 1 FROM "SisReturnLine" r WHERE r."itemId" = i.id)
  AND NOT EXISTS (SELECT 1 FROM "StockCountLine" c WHERE c."itemId" = i.id)
  AND NOT EXISTS (
    SELECT 1 FROM "Slip" s, jsonb_array_elements(CASE WHEN jsonb_typeof(s."shedRows") = 'array' THEN s."shedRows" ELSE '[]'::jsonb END) r
    WHERE r->>'feedItemId' = i.id);

INSERT INTO "AuditEntry" ("at", "user", "farmId", "action", "recordId", "recordNo", "old", "new", "reason")
SELECT to_char(now() AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD"T"HH24:MI:SS'), 'System', NULL, 'delete_item', s.id, s.name,
       s."number" || ' · ' || s.name || ' · ' || s.unit || ' · ' || s.category, NULL,
       'Stray item removed (developer, 10 Dec 2026): use Empty Bags No. 1034'
FROM stray_item s;

-- An approved item request keeps its record; it just no longer points at the item.
UPDATE "ItemRequest" SET "itemId" = NULL WHERE "itemId" IN (SELECT id FROM stray_item);
DELETE FROM "Item" WHERE id IN (SELECT id FROM stray_item);
DROP TABLE stray_item;

COMMIT;
