# 08 · Testing roadmap

How the app is tested from now (end of week 2) to client sign-off, and after the backend arrives. Update the **Coverage** and **Rule map** tables as tests land.

## Principles
1. **Every business rule has an automated test**, run on the server services (fast, no browser) *and* at least once through the screen.
2. **Every keyboard path has an end-to-end test.** Keyboard-first is the product's main promise; it breaks silently.
3. **Test on the client's reality**: 360 px Android with throttled CPU, office PC at 1366 × 768, real A5/A4 printer, a native Urdu reader.
4. **Deterministic data**: one test database (`TEST_DATABASE_URL`, default `awfarms_test`) is reset and seeded before every run (`e2e/global-setup.ts`). The `seed` project (`data.spec.ts`) checks the untouched demo first; everything else runs after it in parallel. Rules / backend tests make their own inactive throwaway farm (`testFarm()` in `e2e/db.ts`); screen tests use unique paper numbers. Two users side by side = two browser contexts (`userPage()`), since the session is a cookie.
5. A week isn't done until `npm run test:e2e` passes and the new screens have tests.

## Test layers

| Layer | What | Tool | Where | Runs |
| --- | --- | --- | --- | --- |
| 1. Static | Types (incl. every Urdu key present), lint | `tsc`, ESLint | — | Every change |
| 2. Rules | Server services + Zod schemas on the test database: stock, numbering, transfers, corrections, cancel, idempotency, seed invariants | Playwright (no browser, `rules` project) | `e2e/rules.spec.ts` | Every change, < 5 s |
| 2a. Backend | Two saves at once (last stock, double receive), parallel retries, audit log can't change, sign-in, a Farm User only reaches their farm, Prepared by from the session, error JSON | Playwright (`rules` project; services + HTTP) | `e2e/backend.spec.ts` | Every change |
| 3. Search | Item search cases: English, Urdu, mixed, number, alias, typo, recent | Playwright | `e2e/search.spec.ts` | Every change |
| 4. Keyboard | Enter flow, line add/remove, pick, save, Esc, shortcuts, tables | Playwright (desktop) | `e2e/keyboard.spec.ts` | Every change |
| 5. Journeys | A user's whole task across screens (farm saves → admin sees) | Playwright, 2 contexts | `e2e/journeys/*.spec.ts` (week 3+) | Every change |
| 6. Phone | 360 px: cards, full-screen search, no horizontal scroll, touch targets ≥ 48 px | Playwright (phone project) | `e2e/phone.spec.ts` | Every change |
| 6a. Navigation | Back on every page but the two homes; Back = history back, direct open → up without stacking; forms (IGP, stock count) empty after Back / forward / same link; OGP Remarks saved + printed | Playwright (desktop) | `e2e/navigation.spec.ts` | Every change |
| 6b. Client issues 20–30 | Item search ↑/↓ highlight + Enter; Tab can't leave an unpicked item; 0.5 of a Qty item; over-challan warning; next slip keeps the last date; item request → approve → searchable; + farm-only | Playwright (desktop) | `e2e/client-issues.spec.ts` | Every change |
| 6c. Users (A10) | Add user → signs in; duplicate username, bad username, no farm, short password refused; new password / deactivate → signed out; not yourself, last Admin; Farm User → 404; keyboard add + Ctrl+S | Playwright (desktop; HTTP + services) | `e2e/users.spec.ts` | Every change |
| 6d. Delete items (A9, T08) | Only never-used items deleted; used + Eggs kept and named; audited; approved request keeps its record; Farm User → 404, empty → 400; keyboard select + bulk confirm, drawer delete | Playwright (desktop; HTTP + services) | `e2e/delete-items.spec.ts` | Every change |
| 6d. Slip search | F6 finds slips by remarks, Purpose of Use, M/s; ی/ي variants; shows the matched text | Playwright (desktop) | `e2e/slip-search.spec.ts` | Every change |
| 6b. Qty widths | Big numbers fit every slip qty box at 360 / 768 / 1024 / 1280 px (1,000,000; 100,000 on phone and for weight) | Playwright (desktop) | `e2e/qty-width.spec.ts` | Every change |
| 7. Visual | Screenshot baselines of key screens, EN-first and UR-first | `toHaveScreenshot` | `e2e/visual.spec.ts` (week 4) | Before each client demo |
| 8. Accessibility | Labels, focus order, contrast, dialogs | `@axe-core/playwright` + manual keyboard pass | `e2e/a11y.spec.ts` (week 5) | Weekly |
| 9. Print / PDF | A5/A4 layout, one page, empty rows not printed, stamp, Urdu font in PDF | Playwright `page.pdf()` + real printer | `e2e/print.spec.ts` (week 4) | Weekly + week 7 |
| 10. Performance | Low-end phone: load, item search keystroke, save | Playwright CPU throttling + Lighthouse | `e2e/perf.spec.ts` (week 6) | Weekly |
| 11. Manual / UAT | Client walk-through, Urdu review, device + printer checks | Checklists below | — | Weeks 4, 7, pilot |

## Week by week

### Week 3 — saving for real (F1, F2, F3, F5)
- Journey: **New IGP saved** → Saved banner shows the real number (`AW02-IGP-1663`), form clears, focus on "New slip", farm stock goes up by Qty Actual Received.
- Journey: **SIS** → summary sheet before → after equals the API's stock; after Confirm, the new balances are the "after" figures.
- Journey: **Receive transfer** → transfer leaves "Waiting to receive"; short receipt → admin dashboard "Open shortfalls" +1.
- **Field errors**: an `ApiError` from the save appears under the right field (e.g. a second tab used the stock first → "Only 6 in stock" on that line).
- **Not saved**: with "fail every save" on (`/dev`), the red banner shows, everything typed stays, and saving again works once the toggle is off.
- **Double save**: two fast Enters / clicks → one slip (check the count through `listSlips`).
- **Leaving**: Back with changes → "Leave without saving?" with focus on Stay; coming back later opens an empty slip (no drafts, client 30 Oct 2026).
- Rules: SIS with only Feed & Mortality saves; empty shed rows are skipped; mortality doesn't change stock.

### Week 4 — OGP, transfers end to end, history, print
- Journey (two browser contexts): **AW-02 sends an OGP to AW-05 → AW-05 sees it waiting → receives 8 of 10 → admin sees "short"** — the main transfer story from the requirements.
- OGP to an outside party for repair → listed as out for repair.
- F6 My slips: search by No., item, type chips, date; F7 detail matches what was saved.
- F8 farm stock: every quantity equals the sum of that item's movements (compare with `getStockCard`); zero items greyed at the bottom.
- **Print** (`page.pdf()` in print media): one A5 page for a 10-line slip, empty rows absent, Prepared by printed, stamp on corrected / cancelled, QR code decodes to the slip URL. On an OGP to a farm, the QR opens F3 at the receiving farm.
- Visual baselines for F1–F5 at 360 px and 1280 px, in both language orders.
- **First client demo checklist** (manual, below).

### Week 5 — Accounts Admin (A1–A5)
- A1 tiles equal counts computed from the API; each tile opens the matching filtered list.
- A2 filters combine (farm + type + dates + item); search by No.; keyboard ↑ ↓ Enter [ ].
- A3 **Correct**: before / after shown, reason required, original marked corrected with links both ways, stock moves by the difference only. **Cancel**: reason required, refused for a received transfer's OGP, refused when stock would go below zero.
- A4 matrix: each All Farms cell = the sum of the farm columns; In transit column = open transfers; sticky column and header while scrolling.
- A5 Resolve shortfall: written off with a reason, leaves the "Open shortfalls" tile.
- **Permissions in the UI**: a Farm User never sees admin actions (hidden, not disabled), and farm URLs only show their own farm.
- Accessibility pass with axe on every screen built so far.

### Week 6 — P2 screens (F9, F10, A6–A11)
- F9 stock card: the running balance's last row = F8 quantity; opening balance first.
- F10 stock count: difference highlighted, reason required, stock equals counted afterwards, the count appears on the stock card.
- A6: approving opens A3 pre-filled; rejecting shows the note on F7.
- A7 reports reconcile: consumption = sum of SIS lines + feed; feed & mortality totals = sum of shed rows; transfers report = A5.
- A11 audit log: every save / correct / cancel / count from this week's tests appears with user, time, old → new, reason; no way to edit or delete.
- Performance budget (below) checked weekly from now on.

### Week 7 — readiness
- **Urdu review** with a native reader: every label, the Nastaliq rendering (no clipped descenders), numbers and dates staying LTR inside Urdu, and the slip names (open question).
- **Devices**: a low-cost Android phone (the farms' actual model, an open question) on 3G-like network; office PC at 1366 × 768.
- **Real printer** at A5 and A4, Urdu included; WhatsApp PDF share on the phone.
- Full regression run plus a manual keyboard-only pass of every slip.
- Sign-off checklist (below) with the client.

### After phase 1 — when the real backend arrives
Done 24 Nov 2026 (the mock was removed, so there is one suite against the real backend):
- ✓ `rules.spec.ts` cases moved to the server services; same inputs give the same message ids.
- ✓ **Auth and permissions** server-side: a Farm User can't read or write another farm's data by editing the URL or request (`backend.spec.ts`).
- ✓ **Concurrency**: three OGPs for the last drill → one saves; double receive → one IGP.
- ✓ **Idempotency** across parallel retries; **audit log** immutability (trigger).

Still to do:
- **Migration**: opening balances loaded = the client's counts.
- **Pilot (from the requirements)**: two weeks at one farm with paper and app side by side; daily reconcile app balances against the paper slips; go-live only when they match for two weeks.

## Rule map (from 01-domain.md)

| # | Rule | Rules test (server services) | Screen test | Status |
| --- | --- | --- | --- | --- |
| 1 | Save is final, stock changes at once | IGP raises stock | IGP / SIS save journeys | ✓ |
| 2 | Stock never below zero, "Only n in stock" | OGP/SIS over stock; same item on two lines | OGP keyboard test | ✓ |
| 3 | Balances from movements only | Seed invariants | A4 All Farms = sum of farms | ✓ |
| 4 | Automatic numbers per farm (`AW02-IGP-1663`) | IGP number format; real slip numbers in the seed | Admin tables show it under the paper No. | ✓ |
| 4 | Paper slip No. required, unique per farm + type | Paper No. test (required, case/space-insensitive, other farm / type ok, seed's SIS-0203 taken) | Saved banner + print show the paper No., not `AW02-…`; "already saved" under the No. box | ✓ |
| 5 | Farm, date, time, number, Prepared by on every slip | Schemas require them | Missing No. listed in the save errors | ✓ |
| 5a | Slip date: any date up to today (previous months too); posted-on stamp automatic | Date test (future refused, 31 and 400 days back ok, postedAt = today) | Future date refused; 2 days back saves; print shows Arrival date + Posted on | ✓ |
| 6 | Unit comes from the item, not editable | — | Week 3: Unit never focused or editable | Todo |
| 7 | Nothing deleted; corrections point to the original | Correction keeps the original | Request → approve → original "Corrected" | ✓ |
| 8 | Received transfer's OGP can't be cancelled | Transfer test | Week 5 A3 | Engine ✓ |
| 9 | Can't receive more than sent | Transfer test | Receive keyboard test | ✓ |
| 10 | Shortfall is amber, still saves | Transfer → short | Transfer journey (short, written off) | ✓ |
| 11 | In transit > 2 days flagged | — | Admin dashboard test | Screen ✓ |
| 12 | Double save → one slip | Idempotency test | Save button disabled while saving; key per slip | Engine ✓ |
| — | Decimals for every unit (client #21; was whole numbers for Qty) | Decimal test | `client-issues.spec.ts` 0.5 Qty | ✓ |
| — | Item requests (client #30): not an item until approved; duplicates refused; reject needs a reason | Item request test | Farm requests → Admin approves on A9 → farm finds it; + only for the farm | ✓ |
| — | Feed bags (client #26): Feed All lines need Bags (whole, ≥ 1) on IGP / OGP / SIS / receive; other items never keep bags; correction can fix bags | Feed bags + transfer of feed tests | IGP Enter through Bags; SIS refused without Bags, summary + print show them; phone Bags box | ✓ |
| 13 | Return unused: ≤ issued − returned, date between issue date and today, once per key, saved SIS only; admin cancel never below zero; correction not below returned; SIS cancel reverses issued − returned | 4 return tests + seed example | `journeys.spec.ts`: keyboard return (over-limit message, stock preview, Used column, stock card row) → admin cancels; `phone.spec.ts`: sheet fits 360 px | ✓ |
| 14 | Daily Report (T07): Eggs in = Total − Hatching − Market − Discarded and Hatching / Market / Discarded Eggs in = their counts (a movement each, none at 0; cancel reverses all); trays / box into stock as typed; sum > Total refused; one per farm per date (free again after cancel); counts corrected (T09); Current Assets items not duplicated, migration inserts re-run as 0 rows | 5 DR tests in `rules.spec.ts` | `daily-report.spec.ts`: Home button + key 4, keyboard path No. → date → counts → Remarks → Save, live eggs to stock, same date refused, sum > Total refused in the browser, admin filter / detail (Correct shown) / print; `phone.spec.ts`: 360 px by touch, no sideways scroll | ✓ |
| — | T11: Correct edits header fields (No. normalised / not used / held by the correction, date not ahead, SIS not after a return, one DR a day, M/s, Remarks ≤ 200, "" clears) and line fields (challan qty, weight, folio, purpose); a new date moves stock out at the old date and in at the new one | 3 tests in `rules.spec.ts` | `correct-add.spec.ts`: Admin Slip details → detail shows the new values, stock unchanged; SIS Purpose only | ✓ |
| — | T10: Correct removes a line (stock back, edits + removals together, IGP removal can't go below 0, last line / SIS with returns / received transfer's IGP refused); farm requests it | 3 tests in `rules.spec.ts` | `correct-add.spec.ts`: farm Remove item (no qty box) → A6 → struck-out line, Keep line / bin, last line has no bin → stock back | ✓ |
| — | T09: Correct adds a missed item (new line, stock for it only, not already on the slip, qty > 0, Bags for feed, not on a received transfer's IGP; an in-transit OGP's added line is received); farm requests it; DR counts corrected (same DR rules, every stock line moves by the difference, lines appear / go with their counts) | 6 tests in `rules.spec.ts` | `correct-add.spec.ts`: farm asks by keyboard → A6 → approve pre-filled; Admin Add line → item search focused → Enter picks; DR request → Admin pre-filled → stock | ✓ |
| — | SIS: no feed rows; Ledger Folio typed; correction keeps paper No. | SIS test | SIS journey (no Feed & Mortality, folio printed) | ✓ |
| — | T14 login: 4-char minimum, 6-digit password, 5 wrong → locked 15 min (right password too), new password unlocks; T13 slip changes under an open Edit / Return dialog | `users.spec.ts` (2) | login screen "Too many wrong passwords"; `correct-add.spec.ts`: line added under open panel, no crash | ✓ |
| — | T12 SIS + Add line: stock up, no stock needed, `false` = Issue still checked; can't be returned; correction keeps direction; cancel blocked below 0 | 2 tests in `rules.spec.ts` | `keyboard.spec.ts`: Enter skips the toggle, Space flips, stock warning goes, summary "+n added"; `journeys.spec.ts`: Issue + Add on AW-06, stock both ways, slip marks the line | ✓ |
| — | T16 Class: optional, kept per line, wrong value refused, item + class on the same line, stock card and reports by class, Admin edit / clear | 2 tests in `rules.spec.ts` | `keyboard.spec.ts`: letter picks, slip and My slips filter; `journeys.spec.ts`: Edit slip, All slips + Gate register filter | ✓ |
| — | T17 Categories: created before any item uses it, blank / same name refused (any case, two at once), audited, Farm User can't create | `categories.spec.ts` | `categories.spec.ts`: add by keyboard, use on a new item, offered in the farm's request form | ✓ |
| — | Every visit opens an empty slip; Home is the end of Back | — | `farm-flow.spec.ts`: leave + return, OGP → New slip → Back → Home, IGP + SIS Back | ✓ |
| — | Find, Excel / PDF export, stock card date range | — | `farm-flow.spec.ts`: `/` Find by paper No. and item (+/− qty), .xlsx downloads, Last 7 days opening balance; `excel.spec.ts` opens the files: merged category rows, no Category column, item count = screen, stock card Bags + total, admin report grouped | ✓ |
| — | Admin enters a farm's slip (A12): same rules, Prepared by = admin | — | `admin-entry.spec.ts`: New slip menu by keyboard → choose farm → IGP saved as AW05-…; top-bar farm preselected + "Only n in stock"; Change farm asks first; admin stock count | ✓ |
| — | 1,970-item list usable on a phone | — | `farm-flow.spec.ts`: F8 hides items at 0 until searched / asked; every item shows its Urdu name (9 Dec 2026). `search.spec.ts` on the client's names | ✓ |

## Coverage today (all screens built, before the backend)
55 tests after the client's issue list (3 Nov 2026), all passing, 3 runs (55 + 110/110). Added: 3 rules (slip date window, paper No., SIS without feed + folio) and `e2e/farm-flow.spec.ts` (7: empty slip on return, Back to Home ×2, Home Find, Excel exports, slip date on screen, paper No. already used).

56 tests after loading the client's 1,970 items (5 Nov 2026): search, keyboard and data cases moved to the client's item names; +1 F8 test.

Before that, 45 tests, all passing, 3 repeated runs with no flakes (135/135): 8 rules · 10 search · 6 keyboard · 6 data · 2 phone (no sideways scroll on all 9 farm routes) · 13 journeys (IGP/SIS save + stock change, save errors, Not saved, leave prompt, transfer end to end in two tabs incl. QR target, correction request → approve, cancel, stock count, my slips search, A4 totals, reports + chart, setup + audit).

72 tests after A12 admin slip entry (21 Nov 2026): +4 in `e2e/admin-entry.spec.ts`, A12 added to the admin Back check.

78 tests after Return unused (21 Nov 2026): +4 rules, +1 journey (farm by keyboard → admin cancels), +1 phone.
87 tests after the backend (24 Nov 2026): rules on the real services, +9 backend (concurrency, idempotency, audit, sign-in, permissions), login test uses username + password + Sign out. 3 runs green.

121 tests after the Daily Report (T07, 28 Nov 2026): +5 rules, +4 `daily-report.spec.ts`, +1 phone (and `/farm/dr/new` in the no-sideways-scroll list).

Still to add: print/PDF page checks (`page.pdf()`), screenshot baselines, axe accessibility, performance budget, fixed test clock.

## Infrastructure to add
- **Fixed clock for tests**: the seed is built around "now", so a run just after midnight sees few slips "today". The seed takes `SEED_NOW`; the server's "today" would need the same override for fully fixed dates.
- **Test ids**: keep using roles and `data-kind` / `data-search`; add `data-testid` only where no stable role exists.
- **CI**: the project isn't a git repository yet. Once it is, run `npm run test:e2e` on every push (GitHub Actions with Chrome); keep traces on failure.
- ✓ **Journey helpers**: `signIn(page, …)` (API login) and `userPage(browser, baseURL, …)` for a second user in its own context (`e2e/helpers.ts`).

## Performance budget (low-end Android, Playwright 4× CPU throttle, Fast 3G)
| Measure | Budget |
| --- | --- |
| Farm home usable (first slip button tappable) | < 3 s |
| Item search: keystroke → results | < 100 ms |
| Save → Saved banner (excluding network) | < 300 ms |
| JavaScript for the farm screens | < 250 KB gzipped |

## Manual checklists

**Client demo (weeks 4, 5, 7)**
- [ ] Reset the demo data on `/dev`; latency 300 ms
- [ ] Farm tab: fill the IGP, SIS and OGP by keyboard only; show "Only n in stock", "Short by n", and the summary sheet
- [ ] Admin tab beside it: the slip appears without a reload
- [ ] Print an OGP; share it as a PDF
- [ ] Switch to "Urdu first" and repeat one slip

**Sign-off (week 7)**
- [ ] All automated tests pass three runs in a row
- [ ] Urdu reviewed by a native reader; corrections applied
- [ ] Tested on the farms' phone model and the office PC
- [ ] Printed at A5 and A4 on the client's printer
- [ ] Every screen has its empty, loading, error and saved states
- [ ] axe: no serious or critical issues
- [ ] Performance budget met
- [ ] Open client questions answered or accepted defaults recorded
