# T15 — AW-04 ↔ AW-05: swap the labels (production)

Developer, 15 Dec 2026: "change aw04 with aw05 — basically swap"; the data entered under AW-04 belongs to AW-05 and the
other way round. Decision (developer): **change the names, the logins, and the historical numbers** — not move the data.
Each farm's records stay at their farm row; everything that *names* the farm swaps.

## What the script changes (`scripts/swap-farms.ts aw04 aw05`)
- **Farm** code + name swap between the two rows (ids `aw04` / `aw05` stay — internal only).
- **Logins:** username `aw04` ↔ `aw05`; each user's name has the code swapped ("AW-04 Store Keeper" → "AW-05 Store
  Keeper"), also as Prepared by / By on that farm's slips, returns, counts, requests and audit entries. Their sessions end.
- **System numbers** `AW04-…` ↔ `AW05-…` everywhere they're stored: slips (and old `-C1` links), slip lines (FK cascade),
  movements, transfers (`T-AW04-OGP-…`, OGP / IGP links), returns (`…-R1`), stock counts, correction requests,
  idempotency keys, and the audit log's record id / No. So each farm's numbers carry its new code, and its counters
  carry on without clashes (new slip at the row now called AW-05: `AW05-SIS-0194`, continuing that farm's own series).
- **Audit log:** append-only by DB trigger; the script switches the trigger off inside its one transaction to relabel
  the numbers and names above, switches it back on before commit, and adds one `setup` entry per farm ("AW-04 → AW-05").
- Untouched: paper Nos., dates, quantities, stock, sheds, other farms.

## Safety
- Takes both farms' save locks; one transaction; seconds.
- **Dry run by default:** does everything, runs the checks, prints before / after, then rolls back. `--apply` commits.
- Checks (abort + roll back if any fails): stock per farm + item identical; row counts identical (+2 audit entries);
  every slip / return / count at a farm starts with that farm's new prefix; no movement points at a missing record.
- Rehearsed on the local test DB (two weeks of demo data): 75 slips, 371 movements, 2 transfers, 1 count, 77 audit
  entries renamed; checks passed; new slips numbered correctly; audit trigger back on afterwards.
- Production: dry run on Neon first, read the output, then `--apply`. A Neon branch taken just before is the backup.

## Tell the client
- Slips printed before the change show the old system number (AW04-…); the paper No. is unchanged, search finds it.
- The AW-04 and AW-05 store keepers now sign in as the *other* username (each keeps their own farm's data). Hand out
  the logins with the new passwords (T14) to the right person.
