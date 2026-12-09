-- Daily Report: Gatta Tray, Plastic Tray and Eggs Box now go into stock from the report, like the eggs.
-- Gatta Tray (the client's item No. 1687) moves from Packing Material to Current Assets with the other report
-- items. Its stock, history and Item No. are unchanged; only the category. One audit row (user "System").
-- Safe to re-run: does nothing once it is in Current Assets.
INSERT INTO "AuditEntry" ("at", "user", "farmId", "action", "recordId", "recordNo", "old", "new", "reason")
SELECT to_char(now() AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD"T"HH24:MI:SS'), 'System', NULL, 'setup', i.id, i.name,
       i.name || ' · ' || i.unit || ' · ' || i.category || ' (No. ' || i.number || ')',
       i.name || ' · ' || i.unit || ' · Current Assets (No. ' || i.number || ')',
       'Daily Report item moved to Current Assets'
FROM "Item" i
WHERE lower(btrim(i."name")) = 'gatta tray' AND i."category" <> 'Current Assets';

UPDATE "Item" SET "category" = 'Current Assets'
WHERE lower(btrim("name")) = 'gatta tray' AND "category" <> 'Current Assets';
