# T11 — Correct: the Admin edits every field of a saved slip

Developer, 9 Dec 2026: "admin should also be able to edit whole slips including all fields like date, truck no etc —
everything present on slips".

## Decisions (developer request; defaults taken)
- **Admin only, inside A3 Correct** (same flow as quantity corrections: reason required, new `-C1` slip, original kept and
  marked corrected, audit `correct` with the changed fields before / after). The farm still asks via Request correction.
- **"Slip details"** block at the top of Correct, four boxes a row, a changed box turns green:
  - every slip: No. (paper), date, time;
  - IGP: From (Supplier / Other) + M/s, Bilty No., Truck No., Driver Name, Demand No., Vide D. Challan No., D. Challan Dated, Remarks;
  - OGP: M/s + Reason (outside party only), Driver Name, Vehicle No., Remarks;
  - Daily Report: Remarks (counts as in T09).
- **Line columns** next to Right quantity: IGP Qty As Per Delivery Challan + Weight; OGP Weight; SIS Ledger Folio + Purpose of Use.
- **Never changed:** the farm, the system number, a transfer's farms (source / destination farm), a received transfer's
  challan qty (= what the OGP sent).

## Rules (server)
- No.: required, normalised like a new slip ("0123" → "IGP-0123"); not used by another slip of this farm and type.
  A changed No. is held by the correction: a new slip can't reuse it (`rulesFor` now also checks live corrections).
- Date: never after today; an SIS can't move after one of its returns; a Daily Report can't move onto a date that has
  another report (and its old date is free again — `saveDR` now checks live versions, `status = saved`).
- Remarks ≤ 200; M/s required where the slip has one; "" clears an optional field.
- Nothing changed → "Nothing changed".
- **Stock and the date:** same date → movements by the difference (as before). New date → what the slip had moved is
  reversed at the old date and the corrected lines are posted at the new date (both under the `-C1` id), so the stock
  card and date reports show the slip on its right day. Totals never change from a date edit alone.

## Tests
`e2e/rules.spec.ts` (3: header + line fields / used No. / clearing; date move with movements per date, future refused,
SIS return; DR date clash and freed date) and `e2e/correct-add.spec.ts` (Admin edits No., date, Truck, M/s, Remarks,
Weight → detail shows them; SIS Purpose only).
