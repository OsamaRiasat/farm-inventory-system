# T10 — Correct: take a line off a saved slip

Developer, 9 Dec 2026: "for the correction, it should also include deletion as well — make sure it's compact".

## Decisions (developer, 9 Dec 2026)
- **Same flow as T09: farm asks, Admin removes.** F7 "Request correction" choices are now three short buttons in one row:
  *Change qty* · *Add item* · *Remove item*. Remove item = pick the line + reason (no quantity box).
- **A3 Correct:** each line has a bin button; a removed line is struck out, red, "Removed", difference −qty, and the bin
  turns into ↶ "Keep line". Opening a farm's remove request from A6 starts with that line struck out.
- Nothing is deleted: as every correction, a new slip `-C1` without the line; the original stays, marked corrected.

## Rules (server)
- One line must stay ("A slip needs at least one line — cancel the slip instead"); the last kept line has no bin.
- Not on a received transfer's IGP (same message as Add); not on an SIS that has returns, because returns point at line
  numbers ("Items came back on this slip — its lines can't be taken off").
- Stock moves back by the removed line; an IGP line whose stock is already used can't be removed ("would go below 0").
- Not on a Daily Report (it has counts, not lines).

## Data
`CorrectionKind` gets `remove` (`ALTER TYPE … ADD VALUE`, safe on live data). Request: `lineIndex` + `remove: true`.
Correction input: `remove: number[]` (line indexes of the original).

## Tests
`e2e/rules.spec.ts` (3: remove + edit together / IGP below 0; guards; farm request → approve) and
`e2e/correct-add.spec.ts` (farm asks → A6 → struck-out line, Keep line / bin, last line has no bin, stock back).
