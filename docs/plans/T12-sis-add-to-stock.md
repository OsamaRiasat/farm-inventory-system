# T12 — SIS: a line can add to stock ("+ Add" toggle)

Developer, 15 Dec 2026: "sometimes we want SIS to add stock values as well — give a button or toggle which by default
uses the deduction, and optionally makes it the opposite, against each item."

## Decisions
- **Per line, default Issue.** New column "Stock / اسٹاک" between Name of Item and Quantity: a button
  `− Issue / جاری` ↔ `+ Add / جمع`. Off (Issue) = stock down, as before. On (Add) = the line's qty goes **into** stock.
- **Keyboard:** Enter passes the toggle by (`data-enter-skip`), so the usual Item → Qty → Bags → Folio → Purpose flow is
  unchanged; Tab / Shift+Tab reach it, Space or Enter flips it. Touch: tap.
- **Rules:** an Add line needs no stock ("Only n in stock" only counts Issue lines, live and on the server). Nothing to
  return from an Add line (returnable 0; the Return unused dialog leaves it out). Correction keeps the line's direction and
  moves stock by the difference the right way; cancel reverses it (refused if the added stock is already used:
  "would go below 0"). Admin's T09 "add a missed line" stays an Issue line.
- **Shown:** summary sheet before → after with "+n added"; saved slip / print: "+3 KG", green, "Added to stock";
  Admin correct panel marks the line; audit line summary "+3"; My slips per-item effect counts it as +.
- Consumption report stays net (issued − added on SIS).

## Data
`SlipLine.addToStock Boolean NOT NULL DEFAULT false` (migration `20261215000000_sis_add_to_stock`, safe on live data).
API / domain: SIS line `addToStock?: true` (false or missing = Issue).

## Tests
`e2e/rules.spec.ts` (2: stock in/out + no stock needed; return refused, correction, cancel),
`e2e/keyboard.spec.ts` (Enter skips the toggle, Space flips, stock warning goes, summary "+n added"),
`e2e/journeys.spec.ts` (save with one Issue + one Add line, stock both ways, slip marks the line).
