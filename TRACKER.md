# Work tracker

Shared status board for tasks that **several Claude sessions work on at once**.
Each task has its own plan doc under `docs/plans/` — read it before you start; it holds the decisions
already taken, so nobody re-asks. Client sheet rows stay in `docs/client-issues.md`; the "Client #" column links them.

## Rules for every session

1. **Never edit the Status / Owner / Updated / Commit / Verified columns or the Log by hand.** Use
   `scripts/tracker.sh` (works from the repo or any worktree; it always writes this file in the main checkout).
   It holds a lock while it writes and refuses to claim a row that isn't `pending`, so two sessions
   can't pick the same task.
2. **Claim before you touch code:** `scripts/tracker.sh next <who>` takes the highest-priority pending row,
   `scripts/tracker.sh claim T03 <who>` a specific one. Refused → someone has it; pick another.
3. **`<who>`** is a short label unique to your session, e.g. `s-t03-bags`. Use the same label throughout.
4. **Move the row forward:** `pending → working → worked → committed → deployed`
   - `working` — a session is on it now. Leave it alone.
   - `worked` — done locally: code + tests, `npm run lint` and `npm run test:e2e` green. Not committed.
   - `committed` — committed (and pushed) to `main`. Pass `--commit <short sha>`.
   - `deployed` — live on Vercel, **and** `prisma migrate deploy` has run on Neon if the task has a migration.
   - `blocked` — waiting on someone (say who / what in `--note`). `no-issue` — checked, nothing to do.
5. **Verified** is separate from Status: after checking in a real browser (local dev, or the live URL after deploy)
   run `scripts/tracker.sh verify T03 <who> pass --note "what you checked"` (or `fail` + what broke).
6. **Stopping without finishing?** `scripts/tracker.sh release T03 <who> --note "why / where you got to"`.
   A `working` row whose Updated time is hours old is probably abandoned: read its Log (`scripts/tracker.sh show T03`)
   before taking it with `--force`.
7. Put context in the Log with `--note` (or `scripts/tracker.sh log T03 <who> --note "…"`). The script appends; never rewrite past lines.
8. **Two sessions coding at once → one git worktree each**, in `../farm-inventory-worktrees/<id>-<slug>`
   (`git worktree add -b t03-feed-bags ../farm-inventory-worktrees/t03-feed-bags main`, copy `.env`, then
   `cp -cR ../../farm-inventory-system/node_modules node_modules` and `npx prisma generate` —
   a **symlinked** `node_modules` breaks `next build` (Turbopack won't read outside the worktree). Only commit `TRACKER.md`
   from the main checkout, never from a worktree branch.
   **Testing in parallel:** give each session its own test database and port, or runs wipe each other's data:
   in the worktree's `.env` set `TEST_DATABASE_URL=…/awfarms_test_<id>`, and run `PW_PORT=31xx npx playwright test`.
   The global setup runs `prisma migrate reset`, which Prisma refuses from an agent until the user consents
   (env `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION` = their exact words) — ask once, name the database.
   `next build` sometimes stops on a "security vulnerability" notice: run it again until it succeeds, or the tests run an old build.
9. Commits: author Usama Riasat, **no** Claude co-author line. At session end update `docs/progress.md`, and if the
   task closes a client row, set it in `docs/client-issues.md` too.

```sh
scripts/tracker.sh list                  # every row
scripts/tracker.sh list pending          # what is free
scripts/tracker.sh next s-a              # claim the next free row (prints its plan path)
scripts/tracker.sh show T02              # row + plan + its Log lines
scripts/tracker.sh set T02 worked s-a --note "migration + seed + tests, 98 pass"
scripts/tracker.sh set T02 committed s-a --commit abc1234
scripts/tracker.sh verify T02 s-a pass --note "Regulator once, stock 7 = 3 + 4 on aw02"
scripts/tracker.sh set T02 deployed s-a --note "migrate deploy on Neon ok"
scripts/tracker.sh release T02 s-a --note "blocked on X"
scripts/tracker.sh add T07 Normal "New task title" docs/plans/T07-slug.md --client "#32"
```

## Board

Batch 1 — developer's list of 28 Nov 2026. Decisions in each plan doc.

| ID | Priority | Status | Owner | Updated | Commit | Verified | Title | Plan | Client # |
|---|---|---|---|---|---|---|---|---|---|
| T01 | High | deployed | s-batch1 | 2026-11-28 08:21 | 34b380a | pass 11-28 08:21 | Request-new-item "+" only on IGP (not OGP / SIS) | docs/plans/T01-request-item-igp-only.md | #30 |
| T02 | High | deployed | s-batch1 | 2026-11-28 08:21 | 241e6ee | pass 11-28 08:21 | Remove duplicate items (keep the Stock in Store copy), live DB via migration | docs/plans/T02-dedupe-items.md | #28 |
| T03 | High | deployed | s-batch1 | 2026-11-28 08:21 | cc34e39 | pass 11-28 08:21 | Feed All: Bags + KG on slip lines | docs/plans/T03-feed-bags.md | #26 |
| T04 | Normal | deployed | s-batch1 | 2026-11-28 08:21 | 7b831ed | pass 11-28 08:21 | Farm slip search also matches remarks / purpose / M/s / driver… | docs/plans/T04-search-remarks.md | — |
| T05 | Normal | deployed | s-batch1 | 2026-11-28 08:21 | 7b831ed | pass 11-28 08:21 | Admin: add users, edit users, set a new password | docs/plans/T05-admin-users.md | — |
| T06 | Normal | deployed | s-batch1 | 2026-11-28 08:21 | 61e8201 | pass 11-28 08:21 | Excel: formatted .xlsx, items grouped by category (merged rows) | docs/plans/T06-excel-xlsx.md | — |
| T07 | High | deployed | s-t07-dr | 2026-11-28 08:52 | a6a18d5 | pass 11-28 08:40 | Daily Report slip (DR) + Current Assets items | docs/plans/T07-daily-report.md | — |
| T08 | Normal | deployed | s-t08-delete | 2026-12-03 06:55 | bc73f9c | — | Admin: delete items (one or many) — only never-used items | docs/plans/T08-delete-items.md | — |
| T09 | High | deployed | s-t09-correct | 2026-12-09 14:33 | b18d5ff | — | Correct: add a missed item line (farm asks, Admin adds) + correct Daily Report counts | docs/plans/T09-correct-add-item-dr.md | — |
| T10 | High | deployed | s-t10-remove | 2026-12-09 16:19 | 984226d | — | Correct: remove a line (farm asks, Admin strikes it out) | docs/plans/T10-correct-remove-line.md | — |
| T11 | High | deployed | s-t11-edit | 2026-12-09 16:37 | 036ff03 | — | Correct: Admin edits every field (date, No., Truck, M/s, Remarks, line columns) | docs/plans/T11-correct-edit-all-fields.md | — |
| T12 | High | deployed | s-t12-sis-add | 2026-12-15 17:15 | f09d268 | — | SIS: per-line + Add toggle (line adds to stock instead of issuing) | docs/plans/T12-sis-add-to-stock.md | — |
| T13 | High | deployed | s-t13-edit | 2026-12-15 17:15 | 307e42f | — | Admin edits a slip in place (no -C1 versions), as many times as needed | docs/plans/T13-edit-in-place.md | — |
| T14 | High | deployed | s-t14-pw | 2026-12-15 17:33 | 549a681 | pass 12-15 17:33 | Simple number passwords on production (+ wrong-password lockout) | docs/plans/T14-simple-passwords.md | — |
| T15 | High | deployed | s-t15-swap | 2026-12-15 17:33 | 549a681 | pass 12-15 17:33 | Swap AW-04 and AW-05 data on production | docs/plans/T15-swap-aw04-aw05-data.md | — |
| T16 | High | deployed | s-t16-class | 2026-12-23 14:43 | 5610d2b | — | Class (Permanent / Discarded / Temporary) on IGP / OGP / SIS lines + wider number boxes | docs/plans/T16-item-class.md | — |
| T17 | Normal | deployed | s-t17-cat | 2026-12-23 16:10 | 201b85c | — | Admin creates item categories (Items → Categories tab) | docs/plans/T17-categories.md | — |

**Overlap to watch**
- T02 and T03 both add a Prisma migration. Whoever lands second rebases and gives theirs the later timestamp folder name.
- T01 and T03 both change `src/components/slip/slip-lines.tsx` (T01: `allowRequest` prop; T03: Bags column). Small, but rebase carefully.
- T03 and T06: the stock card Excel gets a Bags column only if T03 is in; T06 shouldn't wait for it.
- T02 and T05 both edit `src/server/services/setup.ts` (items vs users) — different functions.
- T02 + T03 deploy: both need `prisma migrate deploy` on Neon before (or with) the Vercel deploy.

**Deploy checklist (batch 1)** — nothing is pushed yet; T01, T02, T03, T06 are committed on local `main`, T04 / T05 on branch `t04-t05-search-users`.
1. Merge T04 / T05 (rebase on main first: seed is 1,947 items, slip lines have `bags`), `npm install` (exceljs), `npm run lint` + `npm run test:e2e` green.
2. Push `main` (this deploys to Vercel).
3. `prisma migrate deploy` on Neon, before or with the deploy: `20261128000000_dedupe_items` (T02), `20261128000001_slip_line_bags` (T03).
4. Check on the live URL (ask the developer before writing to live data): Regulator once in item search (T02); Feed All IGP has a Bags box (T03); slip search by remarks (T04); Admin → Users add / edit / password (T05); Excel downloads open in Excel, grouped by category (T06).
5. Each row: `scripts/tracker.sh set Txx deployed <who> --note "…"`, and `verify` with what was checked live.

## Log
- 2026-11-28 07:30 · T01–T06 · added as pending · plan approved by the developer (feed bags = Bags + KG both typed; dedupe keeps Stock in Store, Liquid Soap → QTY; users = add + edit + password; Excel = .xlsx for stock, stock card, admin reports)
- 2026-11-28 07:35 · T01 · pending → working · by s-t01-igp-request
- 2026-11-28 07:36 · T04 · pending → working · by s-t04t05
- 2026-11-28 07:36 · T05 · pending → working · by s-t04t05
- 2026-11-28 07:37 · T01 · working → worked · by s-t01-igp-request · allowRequest prop on SlipLines, IGP only; e2e 95 pass (Playwright, local build + awfarms_test)
- 2026-11-28 07:37 · T01 · verify pass · by s-t01-igp-request · Playwright Chromium vs local build: + on farm IGP, none on OGP/SIS, Enter on No item found opens nothing there
- 2026-11-28 07:37 · T01 · worked → committed · by s-t01-igp-request · commit 34b380a · local commit, not pushed (push deploys)
- 2026-11-28 07:38 · T02 · pending → working · by s-batch1
- 2026-11-28 07:41 · T03 · pending → working · by s-t03t06
- 2026-11-28 07:41 · T06 · pending → working · by s-t03t06
- 2026-11-28 07:44 · T04 · working → worked · by s-t04t05 · F6 search matches remarks/M/s/driver/Purpose of Use etc. + shows matched text; e2e/slip-search.spec.ts; branch t04-t05-search-users (worktree), lint + 100 tests green on scratch DB
- 2026-11-28 07:44 · T05 · working → worked · by s-t04t05 · A10 add/edit user + set new password; POST /api/users, /users/[id], /users/[id]/password; sign-out on password/deactivate, self + last-admin guards, audit; e2e/users.spec.ts (5); same branch
- 2026-11-28 07:45 · T02 · working → worked · by s-batch1 · migration verified on scratch demo DB (1,947 items, no orphans, balances unchanged); e2e 97 pass
- 2026-11-28 07:45 · T02 · verify pass · by s-batch1 · scratch DB: Regulator once (Stock in Store), aw02 balance 8 = both copies; index refuses ' REGULATOR '; UI not clicked through
- 2026-11-28 07:45 · T02 · worked → committed · by s-batch1 · commit 241e6ee · local commit on main, not pushed. Deploy needs prisma migrate deploy on Neon
- 2026-11-28 07:45 · T03 · note · by s-batch1 · FYI from T02: main has migration 20261128000000_dedupe_items, give T03's migration a later folder name; seed now 1,947 items so the random demo history changed, tests must not hard-code the hatchery's OGP-0047 (use /OGP-\d{4}/, see e2e/data.spec.ts + keyboard.spec.ts)
- 2026-11-28 07:45 · T04 · note · by s-batch1 · FYI from T02: rebase on main before merging, seed is now 1,947 items and OGP-0047 is no longer fixed in the demo data
- 2026-11-28 07:52 · T03 · working → worked · by s-t03t06 · branch t03-t06-bags-xlsx @ 9927e02; migration 20261128000001_slip_line_bags (after T02's 20261128000000); lint + e2e 99/100 (journeys return-unused diesel race on aw02, passes alone)
- 2026-11-28 07:52 · T03 · verify pass · by s-t03t06 · Playwright Chrome vs local build: IGP Enter Qty Received → Bags → Weight → new line; SIS refused without bags, summary '2 bags', print Bags column; phone 360px Bags box
- 2026-11-28 08:02 · T06 · working → worked · by s-t03t06 · branch t03-t06-bags-xlsx @ 13a29d5 (on top of T03 9927e02); exceljs 4.4.0 → main needs npm install after merge; lint + e2e 102/103 (same journeys diesel race, passes alone)
- 2026-11-28 08:02 · T06 · verify pass · by s-t03t06 · files opened in LibreOffice (PDF render): stock grouped with merged category rows, Urdu rows readable; card with Bags + bold total. Developer still to open in Excel
- 2026-11-28 08:02 · T03 · note · by s-t03t06 · not merged to main / not pushed: main checkout has T02 uncommitted, push deploys. Merge branch t03-t06-bags-xlsx after T02; migration then needs migrate deploy on Neon
- 2026-11-28 08:04 · T03 · worked → committed · by s-t03t06 · commit cc34e39 · ff-merged to main (local, not pushed); rebased on T02, e2e 105/105; deploy needs prisma migrate deploy (slip_line_bags)
- 2026-11-28 08:04 · T06 · worked → committed · by s-t03t06 · commit 61e8201 · ff-merged to main (local, not pushed); npm install needed for exceljs; e2e 105/105
- 2026-11-28 08:06 · T03 · note · by s-t03t06 · supersedes the 08:02 note: now merged to main (cc34e39), still NOT pushed. To finish (→ deployed): 1) push main 2) prisma migrate deploy on Neon (20261128000000_dedupe_items + 20261128000001_slip_line_bags) before / with the Vercel deploy 3) on the live URL check a Feed All IGP shows a Bags box (ask the developer first: live is the client's data) 4) scripts/tracker.sh set T03 deployed
- 2026-11-28 08:06 · T03 · note · by s-t03t06 · what shipped: Bags (whole number >= 1, required) on Feed All lines of IGP / OGP / SIS / receive (pre-filled from OGP, required only if qty received > 0); other items never keep bags; stock stays KG; bags on SIS summary, slip detail + print, admin correction (editable), stock card rows. Client #26 set done in docs/client-issues.md
- 2026-11-28 08:06 · T06 · note · by s-t03t06 · to finish: 1) npm install on every checkout / Vercel build (new dependency exceljs 4.4.0) 2) developer opens a stock report, a stock card and an admin report .xlsx in real Excel and confirms the layout (only LibreOffice checked so far) → then scripts/tracker.sh verify T06 ... with what was checked 3) push + scripts/tracker.sh set T06 deployed (no migration)
- 2026-11-28 08:06 · T06 · note · by s-t03t06 · what shipped: farm stock report (Home + F8) grouped by category with merged shaded rows, no Category column; stock card with header block, opening row, bold total, Bags for feed; admin reports Excel button wired (stock on hand grouped). CSV export removed (downloadCsv gone)
- 2026-11-28 08:06 · T03 · note · by s-t03t06 · known flaky test (not from T03/T06): e2e/journeys.spec.ts 'return unused … diesel' races journeys.spec.ts:44 on aw02 diesel in full parallel runs; passes alone. Needs its own testFarm or serial mode — not fixed
- 2026-11-28 08:06 · T06 · note · by s-t03t06 · cleanup left: worktree ../farm-inventory-worktrees/t03-t06-bags-xlsx (branch t03-t06-bags-xlsx, merged) and test DB awfarms_test_t03 can be removed
- 2026-11-28 08:09 · T04 · note · by s-t04t05 · committed 232380f on branch t04-t05-search-users (not merged to main, not pushed)
- 2026-11-28 08:09 · T05 · note · by s-t04t05 · committed 232380f on branch t04-t05-search-users (not merged to main, not pushed)
- 2026-11-28 08:09 · T04 · note · by s-batch1 · merging 232380f to main (rebase in worktree ../farm-inventory-worktrees/t04-t05-merge, branch t04-t05-merge), developer asked; please don't rebase t04-t05-search-users meanwhile
- 2026-11-28 08:12 · T04 · worked → committed · by s-batch1 · commit 7b831ed · rebased s-t04t05's 232380f onto main (only progress.md conflicted, kept both), ff-merged; e2e 111/111 on own DB + port; not pushed
- 2026-11-28 08:12 · T05 · worked → committed · by s-batch1 · commit 7b831ed · same commit as T04; not pushed
- 2026-11-28 08:18 · T01 · committed → deployed · by s-batch1 · pushed 6594b23, Vercel prod Ready (farm-inventory-system-seven.vercel.app); Neon backup taken, migrate deploy of dedupe_items + slip_line_bags OK
- 2026-11-28 08:18 · T02 · committed → deployed · by s-batch1 · pushed 6594b23, Vercel prod Ready (farm-inventory-system-seven.vercel.app); Neon backup taken, migrate deploy of dedupe_items + slip_line_bags OK
- 2026-11-28 08:18 · T03 · committed → deployed · by s-batch1 · pushed 6594b23, Vercel prod Ready (farm-inventory-system-seven.vercel.app); Neon backup taken, migrate deploy of dedupe_items + slip_line_bags OK
- 2026-11-28 08:18 · T04 · committed → deployed · by s-batch1 · pushed 6594b23, Vercel prod Ready (farm-inventory-system-seven.vercel.app); Neon backup taken, migrate deploy of dedupe_items + slip_line_bags OK
- 2026-11-28 08:18 · T05 · committed → deployed · by s-batch1 · pushed 6594b23, Vercel prod Ready (farm-inventory-system-seven.vercel.app); Neon backup taken, migrate deploy of dedupe_items + slip_line_bags OK
- 2026-11-28 08:18 · T06 · committed → deployed · by s-batch1 · pushed 6594b23, Vercel prod Ready (farm-inventory-system-seven.vercel.app); Neon backup taken, migrate deploy of dedupe_items + slip_line_bags OK
- 2026-11-28 08:18 · T02 · note · by s-batch1 · LIVE DB: 1,971 → 1,948 items, 23 merges + 23 audit rows, 0 orphans, 12 rows moved to kept copies, all 300 item/farm balances identical to the pre-migration backup (farm-inventory-backups/neon-before-batch1-20261128.dump)
- 2026-11-28 08:18 · T03 · note · by s-batch1 · LIVE DB: SlipLine.bags column present
- 2026-11-28 08:21 · T01 · verify pass · by s-batch1 · LIVE aw01: + on IGP, none on OGP / SIS
- 2026-11-28 08:21 · T02 · verify pass · by s-batch1 · LIVE: API 1,948 items, no duplicate names, Regulator once (Stock in Store); balances identical to backup
- 2026-11-28 08:21 · T03 · verify pass · by s-batch1 · LIVE aw01: Feed All on IGP and SIS shows Bags box, none before an item is picked (not saved)
- 2026-11-28 08:21 · T04 · verify pass · by s-batch1 · LIVE aw01 F6: 'royal office' → IGP-2125 + IGP-2090, 'exchange' → OGP-2103, 'new filter' → IGP-2105 (remarks)
- 2026-11-28 08:21 · T05 · verify pass · by s-batch1 · LIVE admin: added verify-test (aw01), signed in, Set new password → old pw refused / new works, deactivated → can't sign in, 0 sessions left; audit add_user/set_password/edit_user. verify-test left inactive on live
- 2026-11-28 08:21 · T06 · verify pass · by s-batch1 · LIVE: farm stock .xlsx 17 merged category rows, 296 items = screen; admin stock-on-hand .xlsx 20 merged ranges, no Category column. Still to open in real Excel by the developer
- 2026-11-28 08:25 · T07 · added as pending (High) · Daily Report slip (DR) + Current Assets items
- 2026-11-28 08:25 · T07 · pending → working · by s-t07-dr
- 2026-11-28 08:40 · T07 · working → worked · by s-t07-dr · DR slip + Current Assets items, migration 20261128000002_daily_report; lint + build + e2e 121 (DR tests all green; only T01 item-request test flaked in the full run, passes alone)
- 2026-11-28 08:40 · T07 · verify pass · by s-t07-dr · Playwright Chrome vs local build: F1 4th button + key 4, keyboard No.→date→counts→Remarks→Save, live eggs 750, same date refused, admin filter/detail/print; screenshots of form + print checked; 360px by touch
- 2026-11-28 08:52 · T07 · worked → committed · by s-t07-dr · commit a6a18d5 · pushed to main
- 2026-11-28 08:52 · T07 · committed → deployed · by s-t07-dr · Neon backup farm-inventory-backups/neon-before-t07-20261128.dump (pg_dump 18), migrate deploy 20261128000002_daily_report OK; Vercel prod Ready; live /api/slips/dr route present. Not yet clicked through signed in (live = client data)
- 2026-12-03 06:29 · T08 · added as pending (Normal) · Admin: delete items (one or many) — only never-used items
- 2026-12-03 06:29 · T08 · pending → working · by s-t08-delete
- 2026-12-03 06:36 · T08 · working → worked · by s-t08-delete · 125 tests pass
- 2026-12-03 06:36 · T08 · worked → committed · by s-t08-delete · commit bc73f9c · on branch t08-delete-items, not merged: main has another session's uncommitted en/ur.json edits
- 2026-12-03 06:40 · T08 · note · by s-t08-delete · merged into main (dd35a80) after 5a229f7; full suite 124/125, farm-flow OGP test flaked once, passes alone
- 2026-12-03 06:55 · T08 · committed → deployed · by s-t08-delete · Vercel q588d5wp3 Ready; no migration; /api/items/delete live (401 signed out)
- 2026-12-09 14:10 · T09 · added as pending (High) · Correct: add a missed item line (farm asks, Admin adds) + correct Daily Report counts
- 2026-12-09 14:10 · T09 · pending → working · by s-t09-correct
- 2026-12-09 14:27 · T09 · working → worked · by s-t09-correct · add line + DR counts, farm request kinds, migration columns-only; 135/135
- 2026-12-09 14:31 · T09 · worked → committed · by s-t09-correct · commit b18d5ff · rebased on DR stock commits 38dd332/8afdbe7; drLines shared
- 2026-12-09 14:33 · T09 · committed → deployed · by s-t09-correct · Vercel 2a7lms4qb Ready; migrate deploy on Neon ok (4 old requests → kind qty)
- 2026-12-09 16:16 · T10 · added as pending (High) · Correct: remove a line (farm asks, Admin strikes it out)
- 2026-12-09 16:16 · T10 · pending → working · by s-t10-remove
- 2026-12-09 16:16 · T10 · working → worked · by s-t10-remove · remove lines + farm request kind; compact 3-button choice; tests green
- 2026-12-09 16:19 · T10 · worked → committed · by s-t10-remove · commit 984226d
- 2026-12-09 16:19 · T10 · committed → deployed · by s-t10-remove · Neon migrate 20261209000003 ok; Vercel 4rfsqk22e Ready
- 2026-12-09 16:33 · T11 · added as pending (High) · Correct: Admin edits every field (date, No., Truck, M/s, Remarks, line columns)
- 2026-12-09 16:33 · T11 · pending → working · by s-t11-edit
- 2026-12-09 16:33 · T11 · working → worked · by s-t11-edit · header + line fields on Correct; date move re-posts stock; tests green
- 2026-12-09 16:35 · T11 · worked → committed · by s-t11-edit · commit 036ff03
- 2026-12-09 16:37 · T11 · committed → deployed · by s-t11-edit · auto-deployed from main push; Vercel bun8n2yb6 Ready
- 2026-12-15 15:45 · T12 · added as pending (High) · SIS: per-line + Add toggle (line adds to stock instead of issuing)
- 2026-12-15 15:45 · T12 · pending → working · by s-t12-sis-add
- 2026-12-15 15:52 · T12 · working → worked · by s-t12-sis-add · toggle + migration + 4 tests; lint, build, 148/148 e2e green
- 2026-12-15 15:58 · T12 · worked → committed · by s-t12-sis-add · commit f09d268 · committed, not pushed yet; Neon migration still to run
- 2026-12-15 16:22 · T13 · added as pending (High) · Admin edits a slip in place (no -C1 versions), as many times as needed
- 2026-12-15 16:22 · T13 · pending → working · by s-t13-edit
- 2026-12-15 16:22 · T13 · working → worked · by s-t13-edit · in-place edit + edit history on slip; lint, build, 149/149 e2e green
- 2026-12-15 16:24 · T13 · worked → committed · by s-t13-edit · commit 307e42f · committed, not pushed yet
- 2026-12-15 16:28 · T14 · added as pending (High) · Simple number passwords on production (+ wrong-password lockout)
- 2026-12-15 16:28 · T15 · added as pending (High) · Swap AW-04 and AW-05 data on production
- 2026-12-15 16:34 · T14 · pending → working · by s-t14-pw
- 2026-12-15 16:34 · T15 · pending → working · by s-t15-swap
- 2026-12-15 16:47 · T14 · working → worked · by s-t14-pw · min 4, lockout + migration, set-passwords script; 152/152 x2. Prod run pending
- 2026-12-15 16:47 · T15 · working → worked · by s-t15-swap · rename approach (names, logins, numbers incl. audit); script rehearsed on test DB. Prod run pending
- 2026-12-15 17:04 · T14 · worked → committed · by s-t14-pw · commit 549a681
- 2026-12-15 17:04 · T15 · worked → committed · by s-t15-swap · commit 549a681 · script committed; prod run pending
- 2026-12-15 17:15 · T12 · committed → deployed · by s-t12-sis-add · rebased onto Empty Bags; now in 2dea182; migration on Neon ok; live in 282ce15
- 2026-12-15 17:15 · T13 · committed → deployed · by s-t13-edit · rebased; now a153c03; live in 282ce15
- 2026-12-15 17:15 · T14 · note · by s-t14-pw · rebased: now 652fe1b; lockout migration on Neon ok, code live in 282ce15; passwords not set yet
- 2026-12-15 17:30 · T15 · committed → deployed · by s-t15-swap · applied on Neon with --keep-names (names already swapped by hand): aw04 row now AW-05 MUDKAY / login aw05, aw05 row AW-04 KALIYAN / login aw04; 236 slips, 1118 movements, 42 transfers, 245 audit rows renumbered; checks passed; backup pg_dump taken before
- 2026-12-15 17:33 · T14 · committed → deployed · by s-t14-pw · 12 logins set to random 6-digit numbers on Neon (list handed to developer, file deleted); live sign-in checked: admin, aw04 (→ AW-04 KALIYAN), aw05 (→ AW-05 MUDKAY); old password rejected
- 2026-12-15 17:33 · T15 · verify pass · by s-t15-swap · live: aw04 signs in to farm row aw05 (AW-04 KALIYAN), aw05 to aw04 (AW-05 MUDKAY); DB checks clean
- 2026-12-15 17:33 · T14 · verify pass · by s-t14-pw · live sign-in with new numbers ok for admin/aw04/aw05
- 2026-12-23 14:24 · T16 · added as pending (High) · Class (Permanent / Discarded / Temporary) on IGP / OGP / SIS lines + wider number boxes
- 2026-12-23 14:24 · T16 · pending → working · by s-t16-class
- 2026-12-23 14:34 · T16 · working → worked · by s-t16-class · class per line + wider boxes; full suite green (164) in two halves; NOT committed; Neon migration 20261223000000_item_class needed before push
- 2026-12-23 14:34 · T16 · note · by s-t16-class · correction: 1 journey test (Admin edits class) still failing, being looked at
- 2026-12-23 14:35 · T16 · note · by s-t16-class · fixed: that test now uses its own slip. Every test has passed on the final app build (full run in two halves, then reruns of excel / journeys / data after test-only fixes). Not committed; Neon migration first
- 2026-12-23 14:43 · T16 · worked → committed · by s-t16-class · commit 5610d2b
- 2026-12-23 14:43 · T16 · committed → deployed · by s-t16-class · migrate deploy on Neon ok, then pushed; Vercel production Ready. Live signed-in check not done
- 2026-12-23 15:36 · T17 · added as pending (Normal) · Admin creates item categories (Items → Categories tab)
- 2026-12-23 15:36 · T17 · pending → working · by s-t17-cat
- 2026-12-23 15:40 · T17 · working → worked · by s-t17-cat · Categories tab; every one of 166 tests passed on the final build (two halves + rerun of OGP / phone after a test-selector fix; other failures were Chrome not launching). Not committed; Neon migration 20261223000001_item_category first
- 2026-12-23 16:10 · T17 · worked → committed · by s-t17-cat · commit 201b85c
- 2026-12-23 16:10 · T17 · committed → deployed · by s-t17-cat · migrate deploy on Neon ok, then pushed; Vercel production Ready; /api/categories answers 401 without a session. Live signed-in check not done
