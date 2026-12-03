# T08 — Admin deletes items (one, or many at once)

**Tracker:** T08 · **Priority:** Normal
**Request (developer, 3 Dec 2026):** "admin should also be able to delete items from the system; add bulk delete as well."

## Decisions
- Hard rule 7 ("nothing is deleted") is about **history**. So an item is deleted for good **only if nothing ever used
  it**: no stock movement, slip line, SIS return line, stock count line or old Feed All shed row. Used items are kept
  and named back: "Not deleted (already used — make them Inactive instead): …". The existing Active box hides them.
- **Eggs** and **Hatching Eggs** are never deleted: the Daily Report looks them up by name (T07).
- An approved item request whose item is deleted keeps its record, with `itemId` cleared.
- One audit row per deleted item (`delete_item`, old = "No. · name · unit · category").
- The delete holds every farm's lock (`withFarmLock`), so no slip can start using an item halfway through.
- Item No. of a deleted item isn't reserved: if it was the highest, the next added item takes it.

## Built
- Service `deleteItems({ ids, by })` in `src/server/services/setup.ts` → `{ deleted, kept: names[] }`.
- `POST /api/items/delete` `{ ids }` (Admin; Farm User → 404, empty → 400) · `api.deleteItems`.
- A9 (`src/features/admin/items-setup.tsx`): a checkbox column (+ "Select all shown" in the header) → bar
  "n selected · Delete selected · Clear selection"; "Delete item" in the edit drawer. Both open a confirm dialog
  (focus on Keep; Tab → Delete, Enter). Result shown above the table (`role="status"`).
  Keyboard: Tab to a row's box, Space selects; Enter on the box doesn't open the drawer.
- Side fix: adding two items at once raced for the next Item No. (shown as "This name is already used");
  `writeItem` now takes an advisory lock around it.

## Tests
`e2e/delete-items.spec.ts`: unused deleted / used + Eggs kept and named / audited / name free again; approved
request item; Admin-only + empty list over HTTP; A9 keyboard select, bulk confirm, drawer delete of a used item.
