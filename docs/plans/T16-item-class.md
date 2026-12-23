# T16 — Class on IGP / OGP / SIS lines + wider number boxes

Developer, 23 Dec 2026: "add another field in SIS, IGP and OGP: class, with three options Permanent, Discarded and
Temporary; available everywhere like slips, reports, filters" and "increase the size of the field, the numbers got hidden".

## Decisions
- **Per item line** (developer's choice), **optional** (developer's choice): blank shows as nothing; old slips have none.
- **Recorded only.** Stock is one balance per item, never split by class, so Stock on hand has no Class column or filter.
- Field order: after Quantity / Bags, before Weight (IGP / OGP) or Ledger Folio (SIS). Keyboard: Enter stops on it,
  a letter (P / D / T) or the arrows pick, Enter moves on.
- Receive transfer: filled in from the sender's OGP, can be changed.
- Farm's "Add item" request can carry a class; Admin changes any line's class in Edit slip (audit: "10 (Permanent)").
- An OGP whose transfer is already received can't be edited (existing rule), so its class can't be changed either; the receiver's IGP can.
- **Reports:** column + filter on Consumption (one row per farm + item + class), Item stock card, Gate register, Transfers
  (with a class picked, Sent / Received count that class only) and Out for repair. Not on Stock on hand, Feed & mortality,
  Corrections, Daily reports. Consumption is now summed from the SIS lines (only a line knows its class) instead of the
  movements; totals were identical on the demo history.
- **Filters:** A2 All slips, F6 My slips, stock card (farm + admin), the reports above. Item + class = the same line has both.
- **Widths:** slip pages use up to 80 rem; Quantity / Qty columns grow. Below 1024 px (admin: 1280 px, because of the
  sidebar) each line is a card, 4 boxes a row from 640 px. Variant `table:` in `globals.css`.

## Data
Enum `ItemClass`, nullable `SlipLine.itemClass` and `CorrectionRequest.itemClass` (migration `20261223000000_item_class`,
adds only; run `prisma migrate deploy` on Neon **before** pushing). API: line `itemClass?: "permanent" | "discarded" | "temporary"`,
`SlipFilters.itemClass`, `CorrectionLine.itemClass` (null clears).

## Tests
`rules.spec.ts` (2), `keyboard.spec.ts` (1 + Class stop in the Enter flows), `journeys.spec.ts` (1), `correct-add.spec.ts`, `excel.spec.ts`.
