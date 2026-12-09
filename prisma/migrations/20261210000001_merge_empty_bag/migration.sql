-- Developer, 10 Dec 2026: "Empty Bag" (No. 1971, added on live and already used) is the same thing as the client's
-- "Empty Bags" (No. 1034). Merge it the way duplicates were merged (T02): every row that points at No. 1971
-- (slip lines, movements, SIS returns, stock counts, correction and item requests) moves onto No. 1034, so each
-- farm's bag stock adds up in one item; then No. 1971 is deleted. One audit row. Does nothing if No. 1971 is gone.
-- Units: No. 1971 was made in BG, No. 1034 is QTY (Nos); the developer confirmed 1 BG of empty bags = 1 bag, so
-- the quantities carry over one for one and No. 1034 stays QTY. Any other unit difference stops it (nothing
-- changed). All in one transaction.

BEGIN;

CREATE TEMP TABLE item_merge AS
SELECT l.id AS loser, w.id AS winner, l.unit AS loser_unit, w.unit AS winner_unit
FROM "Item" l, "Item" w
WHERE l."number" = 1971 AND lower(btrim(l."name")) = 'empty bag'
  AND w."number" = 1034 AND lower(btrim(w."name")) = 'empty bags';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM item_merge WHERE loser_unit <> winner_unit AND NOT (loser_unit = 'BG' AND winner_unit = 'QTY')) THEN
    RAISE EXCEPTION 'Empty Bag (No. 1971) and Empty Bags (No. 1034) have different units — not merged';
  END IF;
END $$;

UPDATE "SlipLine"          t SET "itemId" = m.winner FROM item_merge m WHERE t."itemId" = m.loser;
UPDATE "Movement"          t SET "itemId" = m.winner FROM item_merge m WHERE t."itemId" = m.loser;
UPDATE "SisReturnLine"     t SET "itemId" = m.winner FROM item_merge m WHERE t."itemId" = m.loser;
UPDATE "StockCountLine"    t SET "itemId" = m.winner FROM item_merge m WHERE t."itemId" = m.loser;
UPDATE "CorrectionRequest" t SET "itemId" = m.winner FROM item_merge m WHERE t."itemId" = m.loser;
UPDATE "ItemRequest"       t SET "itemId" = m.winner FROM item_merge m WHERE t."itemId" = m.loser;

-- No. 1034 keeps its name, category and unit; it also answers to No. 1971's name and aliases.
UPDATE "Item" w
SET "aliases" = ARRAY(SELECT DISTINCT a FROM unnest(w."aliases" || l."aliases" || ARRAY[lower(btrim(l."name"))]) a)
FROM item_merge m JOIN "Item" l ON l.id = m.loser
WHERE w.id = m.winner;

INSERT INTO "AuditEntry" ("at", "user", "farmId", "action", "recordId", "recordNo", "old", "new", "reason")
SELECT to_char(now() AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD"T"HH24:MI:SS'), 'System', NULL, 'setup', w.id, w.name,
       l.name || ' · ' || l.unit || ' · ' || l.category || ' (No. ' || l.number || ')',
       w.name || ' · ' || w.unit || ' · ' || w.category || ' (No. ' || w.number || ')',
       'Duplicate item merged (developer, 10 Dec 2026); 1 BG = 1 bag'
FROM item_merge m
JOIN "Item" l ON l.id = m.loser
JOIN "Item" w ON w.id = m.winner;

DELETE FROM "Item" i USING item_merge m WHERE i.id = m.loser;

DROP TABLE item_merge;

COMMIT;
