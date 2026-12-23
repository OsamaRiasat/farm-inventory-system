# 01 · Domain

Source: `docs/source/requirements.md`. This file is the short version.

## The problem
Each farm writes paper slips. One accounts person re-types them into QuickBooks: days late, transfers entered twice and never matched, arithmetic done by hand, Urdu→English translated while typing, mortality lost.

The app: the farm's one data-entry person fills in **the same three slips** on phone or PC. Stock updates on save. Transfers link automatically. **Quantities only, never money.**

## Glossary — use these words exactly, everywhere (UI, code, comments)
| Term | Meaning |
| --- | --- |
| **Inward Gate Pass (IGP)** | Goods coming into a farm. Stock **up** by Qty Actual Received |
| **Outward Gate Pass (OGP)** | Goods leaving a farm (to another farm or an outside party). Stock **down** |
| **Stock Issue Slip (SIS)** | Items used at the farm (feed is an item line like any other). Stock **down**. Feed & Mortality per shed was removed at the client's request (30 Oct 2026) |
| **Farm / Hatchery** | A site (11). Holds its own stock |
| **Shed** | Belongs to a farm. Holds no stock. (Was used for SIS feed + mortality; now only on old slips) |
| **M/s** | The party name (supplier, sender, receiver) |
| **Bilty No.** | Transport receipt number |
| **Delivery Challan (D. Challan)** | Sender's delivery note. "Qty As Per Delivery Challan" |
| **Qty Actual Received** | What really arrived. Required |
| **Ledger Folio** | On an SIS line: the page number in the farm storekeeper's own ledger, typed by the farm (client, 30 Oct 2026). Not the item number — that is **Item No.** |
| **No. (paper slip No.)** | The number printed in the farm's paper slip book, typed on every slip as `IGP-0123` / `OGP-0123` / `SIS-0123`. What the farm sees everywhere |
| **System No.** | `AW02-IGP-1663`, automatic, unique across farms. Admin screens show it under the paper No.; farm screens and prints don't |
| **Daily Report (DR)** | The farm's egg and tray counts for one date (T07, 28 Nov 2026): Total Eggs Received, Hatching Eggs, Market Eggs, Discarded Eggs, Gatta Tray, Plastic Tray, Eggs Box, Remarks. Two items go into stock: **Eggs added to stock** = Total − Hatching − Market − Discarded, and Hatching, Market and Discarded Eggs each go into their own item ("Hatching Eggs" 3 Dec 2026; "Market Eggs", "Discarded Eggs" 9 Dec 2026). Gatta Tray, Plastic Tray and Eggs Box go into stock as typed (9 Dec 2026; all seven items in Current Assets), and so do **Empty Bags** (the client's item No. 1034, Stock in Store; 10 Dec 2026). Paper No. `DR-0123`, system number `AW02-DR-0001` |
| **Current Assets** | Item category with Eggs, Gatta Tray, Plastic Tray, Eggs Box (unit QTY = "Nos" / عدد). Gatta Tray was already in the client's list (Packing Material) and is reused, not copied |
| **Arrival / Dispatch / Issue date** | The slip's own date: when goods came in (IGP), went out (OGP) or were used (SIS). Today by default, changeable |
| **Posted on** | When the slip was saved in the app, automatic |
| **Purpose of Use** | Free text (Urdu or English) on SIS lines |
| **Return unused / بچا ہوا واپس** | Items issued on an SIS but not used, brought back into stock (e.g. 1,000 LTR diesel issued, 800 used → 200 returned). The SIS stays as issued and shows **Issued / Returned / Used**. Stock **up** on the return date. No paper slip: numbered `AW02-SIS-0484-R1` (21 Nov 2026) |
| **Mort Male / Mort Female** | Mortality counts per shed per day, on old SIS slips only. Never affected stock |
| **In transit** | Left on an OGP to another farm, not yet received. Belongs to neither farm |
| **Out for repair** | Left on an OGP to outside party (repair) until back on an IGP |
| **Prepared by** | The logged-in user's name, automatic |

Never use accounting words in the Farm User UI (debit, credit, adjustment, vendor, journal…).

## Roles
| | Farm User | Accounts Admin |
| --- | --- | --- |
| Count | 1 per farm (11) | 1 |
| Sees | Own farm only | All farms + All Farms totals |
| Enters | IGP, OGP, SIS, Daily Report, receive transfers, stock counts | Same, for any farm |
| Changes saved slip | No — "Request correction" with reason | Correct / Cancel (original kept) |
| Return unused (SIS) | Yes, on own farm's saved SIS | Yes, any farm; also cancels a wrong return |
| Manages | Nothing | Farms, sheds, items, units, users |

Possible 3rd role (not decided): view-only for Head Office / Purchase → reuses A1–A5, A7 with actions hidden.

## Hard rules (enforce on the server **and** in the form schemas — the same Zod schemas)
1. **No review step.** Save = final; stock changes immediately.
2. **Stock never below zero.** Issue/OGP qty > on-hand → blocked with "Only 6 in stock".
3. **Balances are calculated from movements**, never typed.
4. **System numbers automatic, per farm**: `AW05-SIS-0484`, `AW02-IGP-1663`, `AW02-OGP-1367`. The farm also types the **paper slip No.** (required); it is unique per farm and slip type ("No. IGP-0123 is already saved. Check the number."). Farm screens and prints show the paper No.
5. Every slip has farm, paper No., date, time, posted-on stamp, system number, preparedBy.
5a. **Slip date** (arrival / dispatch / issue) is today by default and can be changed: **never after today** ("Date can't be after today"); **any earlier date is allowed**, previous months included (client issue #18, 6 Nov 2026). A new slip starts on the date of the last slip saved in that browser tab (client #27 — posting a batch of old slips), with an amber "Not today's date" when it isn't today; sign out or a new tab starts at today. The stock check is against today's stock, whatever the date.
6. **Unit comes from the item** and cannot be changed on a line.
7. **Nothing is deleted.** The Admin edits a slip in place (T13, 15 Dec 2026: same No., as often as needed; every edit is in the audit log with before / after and reason; older slips keep their "-C1" versions); cancel reverses stock with a reason. (Only an item nothing ever used can be deleted by the Admin — T08; used items are made Inactive.)
8. An OGP whose transfer is already received **cannot be cancelled**.
9. Receiving farm **cannot receive more than was sent** ("Extra items need a separate IGP").
10. Shortfall (received < challan/sent) is **amber, not an error** — the slip still saves.
11. Transfer in transit > 2 days (configurable) → flagged on the admin dashboard.
12. **Double save must not create two slips** (button disables + idempotency on the save call).
13. **Return unused (SIS):** only on a saved SIS; per line qty > 0 and **≤ issued − already returned** ("Only 200 can be returned"); several partial returns allowed; return date not before the issue date ("Return date can't be before the issue date") and never after today. A wrong return is cancelled by the Admin with a reason (stock back down, never below zero). A correction can't set a line below what was returned ("200 already returned on this line…"). Cancelling the SIS reverses only issued − returned and closes its returns.

14. **Daily Report (T07):** every count a whole number ≥ 0 (only Total Eggs Received must be typed; blanks are 0). Hatching + Market + Discarded **≤ Total Eggs Received** ("Hatching + Market + Discarded (1,100) is more than Total Eggs Received (1,000)"). **One per farm per date** ("A Daily Report for 28 Nov 2026 is already saved (DR-0003). Only one per day.") — a cancelled one doesn't count. Saving adds **one** movement, Eggs in = Total − Hatching − Market − Discarded (none when 0); trays and boxes never move stock. Not corrected — the Admin cancels it (eggs back out, never below zero) and the farm enters it again. Rules in `src/features/daily-report/schema.ts`, run in the browser before saving and again on the server.
15. **SIS + Add line (T12, 15 Dec 2026):** each SIS line issues (stock down) unless its toggle is set to **+ Add** — then its qty goes **into** stock, needs no stock, and can't be returned. Default is Issue. A correction keeps the line's direction; cancel takes added stock back out (never below zero).
16. **Class (T16, 23 Dec 2026):** each IGP / OGP / SIS line may have a class: **Permanent**, **Discarded** or **Temporary**. Optional, recorded only — stock is one balance per item, never split by class.

## Transfers
OGP (farm A → farm B) creates a Transfer `in_transit`. Farm B sees it under "Waiting to receive" → opens F3 (IGP pre-filled from the OGP; only Qty Actual Received is entered). Result: `received` or `short`. Admin resolves shortfalls (write off with reason, or keep open).

## Farms (QuickBooks sites, use as-is)
AW-01, AW-02 Patoki Farm, AW-04, AW-05, AW-06, AW-3A, AW-3B, AW-Hatchery, AW Layer-01 Jagoki, AW Layer-03 Imran Bhullar, Layer-04 Khan. Type: breeder | layer | hatchery. Print header: "SUTLEJ FEEDS BREEDERS" or "SUTLEJ FEEDS LAYER" by farm type.

## Units
`KG | LTR | QTY | BG | ROLL | VIAL | MAUND`. Urdu on slips: عدد (pieces), کلو, لیٹر, گڈی, من (Maund — Rice Husk, client #23). **Decimals for every unit** (0.5 ROLL, 0.5 Qty — client #21, 26 Nov 2026; up to 3 places).

## Out of scope (v1)
Money/prices, data migration, approval step, low-stock alerts, POs, egg/bird sales (the Daily Report records eggs sent to market as a count only), flock records (incl. mortality — removed from the SIS, 30 Oct 2026), HR, offline mode, native app, QuickBooks sync.
