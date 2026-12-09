# T09 — Correct: add a missed item, and correct a Daily Report

Developer, 9 Dec 2026: "in case a farmer has missed something to add as an item [on an already saved slip] … add an option in
the correct to add a new item as well; also this should also be available for Daily Report".

## Decisions (developer, 9 Dec 2026)
- **Farm asks, Admin adds.** The farm still never changes a saved slip. F7 "Request correction" gets a choice:
  *Change a quantity* (as before) or *Add a missing item* (item, qty, Bags for feed, reason). The Admin's A3 "Correct"
  gets **Add line** (item + qty (+ Bags)); opening a farm's add request from A6 pre-fills it.
- **Daily Report: correct the counts.** A3 Correct on a DR shows the 7 counts, before → after. Eggs / Hatching Eggs stock
  moves by the difference (the lines are worked out again, same as on save). F7 "Request correction" on a DR sends the 7
  counts + reason. Replaces the old rule "A DR can't be corrected — cancel and re-enter".

## Rules (server, same messages in the browser)
- Added line: item must exist and be active; not already on the slip ("already on this slip — change its quantity");
  qty > 0; feed items need whole Bags ≥ 1. IGP: Qty As Per Challan = Qty Received = the typed qty.
- No new lines on an IGP that received a transfer (it can only hold what the OGP sent). An in-transit OGP may get one:
  the receiving farm then sees it.
- Stock: per item, after − before; OGP / SIS / DR may not take stock below 0 (same "would go below 0" message).
- DR counts: whole ≥ 0; Hatching + Market + Discarded ≤ Total (same messages as the DR form). At least one count changed.
- A correction is still a new slip `-C1`; the original is marked corrected; audit `correct`.

## Data
`CorrectionRequest` gets `kind` (qty | add | dr), `itemId`, `bags`, `drCounts` (JSON); `lineIndex` / `requestedQty` become
optional. Migration only adds columns / drops NOT NULL: safe on live data, old requests become kind `qty`.
