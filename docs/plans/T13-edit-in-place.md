# T13 — Admin edits a slip in place (no "-C1" versions)

Developer, 15 Dec 2026: "let's not make versions of it — admin should simply be able to edit slips and the changes
should reflect there."

## Decisions
- **Edit = the same slip.** Same id, system No., paper No. (unless the Admin changes it), posted-on stamp, status `saved`.
  As many edits as needed. No new `-C1` slip, nothing marked "corrected".
- **Stock:** the slip's own movements are replaced by the edited slip's (at its — possibly new — date), so the stock card
  shows the slip once with the right quantity. Stock still never goes below zero (checked on the net change).
- **History:** every edit is an audit entry (`correct`: who, when, reason, before / after). The slip page (Admin and
  farm) lists them: "Edited on … by … Reason: …".
- **Words:** A3 button "Edit slip / پرچی میں ترمیم", "Save changes", "Changes saved to AW02-IGP-1663". Farm side
  still "Request correction" → Admin approves → the slip is edited.
- **Old data:** slips corrected before T13 keep their `-C1` versions and banners; editing their latest version works the
  same way (its whole chain's movements are replaced). No migration.
- All T09 / T10 / T11 rules unchanged (add line, remove line, header fields, DR counts, returns, transfers).

## Tests
`e2e/rules.spec.ts` (edit keeps id / No. / status, one movement with the new qty; edit again and again; date change moves
the movement), `correct-add.spec.ts` + `journeys.spec.ts` (Edit slip, Save changes, "Edited on…" on the same page).
