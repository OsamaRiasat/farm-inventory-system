// T15 one-off: two farms' labels were the wrong way round (AW-04 ↔ AW-05). Each farm's records stay at their farm;
// what swaps is everything that names the farm:
//   • the farm's code and name;
//   • its Farm User's username ("aw04" ↔ "aw05") and name ("AW-04 Store Keeper" → "AW-05 Store Keeper"), and that name
//     as Prepared by / By on the farm's slips, returns, counts and requests; their sessions end (sign in again);
//   • system numbers: AW04-IGP-0007 ↔ AW05-IGP-0007 (slips, transfers T-AW04-…, returns …-R1, counts, corrections …-C1)
//     everywhere they're stored, so each farm's numbers carry its (new) code and its counters carry on without clashes;
//   • the audit log's record numbers for them (its append-only trigger is switched off for this one transaction only),
//     plus one "setup" entry per farm saying what was swapped.
// Paper Nos., dates, quantities, stock and every other farm are untouched.
//
//   npx tsx scripts/swap-farms.ts aw04 aw05            # dry run: does it all in a transaction, prints checks, rolls back
//   npx tsx scripts/swap-farms.ts aw04 aw05 --apply    # same, and commits
//   --keep-names   leave the farms' names alone (production, 15 Dec 2026: the names had already been swapped by hand
//                  in Admin → Farms; only codes, logins and numbers were still the wrong way round)
//
// DATABASE_URL picks the database. Takes both farms' save locks, so no slip saves for them while it runs.

import "dotenv/config";
import { nowStamp } from "@/lib/dates";
import { slipPrefix } from "@/lib/slip-rules";
import { db, type Tx } from "@/server/db";

const BY = "Developer (AW-04 / AW-05 swap, T15)";
const reasonOf = (keepNames: boolean) =>
  `Farm labels were the wrong way round: code, ${keepNames ? "" : "name, "}login and system numbers swapped`;

class DryRun extends Error {}

/** Every stored copy of a system number: [table, column]. SlipLine / SisReturnLine / StockCountLine follow by FK cascade. */
const NUMBER_COLUMNS: [string, string][] = [
  ["Slip", "id"],
  ["Slip", "no"],
  ["Slip", "correctionOf"],
  ["Slip", "correctedBy"],
  ["Slip", "transferId"],
  ["Movement", "slipId"],
  ["Transfer", "id"],
  ["Transfer", "ogpId"],
  ["Transfer", "igpId"],
  ["SisReturn", "id"],
  ["SisReturn", "no"],
  ["SisReturn", "sisId"],
  ["StockCount", "id"],
  ["StockCount", "no"],
  ["CorrectionRequest", "slipId"],
  ["CorrectionRequest", "correctionId"],
  ["IdempotencyKey", "recordId"],
  ["AuditEntry", "recordId"],
  ["AuditEntry", "recordNo"],
];

/** Text columns holding a person's name, per table, with the table's farm column. */
const NAME_COLUMNS: [string, string, string][] = [
  ["Slip", "preparedBy", "farmId"],
  ["SisReturn", "by", "farmId"],
  ["SisReturn", "cancelledBy", "farmId"],
  ["StockCount", "preparedBy", "farmId"],
  ["CorrectionRequest", "requestedBy", "farmId"],
  ["ItemRequest", "requestedBy", "farmId"],
  ["AuditEntry", "user", "farmId"],
];

const q = (name: string) => `"${name}"`;
/** JSON with Postgres counts / numerics (bigint, Decimal) as plain numbers. */
const json = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? Number(x) : x));

/** Rewrites "AW04-…" (and "T-AW04-…") in one column: from → to. Prefixes are checked to be [A-Z0-9]+. */
async function renamePrefix(tx: Tx, table: string, col: string, from: string, to: string) {
  const c = q(col);
  return tx.$executeRawUnsafe(
    `UPDATE ${q(table)} SET ${c} = CASE
       WHEN ${c} LIKE '${from}-%' THEN '${to}' || substr(${c}, ${from.length + 1})
       ELSE 'T-${to}' || substr(${c}, ${from.length + 3}) END
     WHERE ${c} LIKE '${from}-%' OR ${c} LIKE 'T-${from}-%'`,
  );
}

async function snapshot(tx: Tx) {
  const rows = (sql: string) => tx.$queryRawUnsafe<Record<string, unknown>[]>(sql);
  return {
    stock: json(await rows(`SELECT "farmId", "itemId", round(sum("qtyIn" - "qtyOut")::numeric, 3) AS q FROM "Movement" GROUP BY 1, 2 ORDER BY 1, 2`)),
    counts: json(
      await rows(`SELECT (SELECT count(*) FROM "Slip") s, (SELECT count(*) FROM "SlipLine") l, (SELECT count(*) FROM "Movement") m,
        (SELECT count(*) FROM "Transfer") t, (SELECT count(*) FROM "SisReturn") r, (SELECT count(*) FROM "StockCount") c,
        (SELECT count(*) FROM "AuditEntry") a`),
    ),
  };
}

async function main() {
  const [a, b] = process.argv.slice(2).filter((x) => !x.startsWith("--"));
  const apply = process.argv.includes("--apply");
  const keepNames = process.argv.includes("--keep-names");
  if (!a || !b || a === b) throw new Error("Usage: swap-farms.ts <farmId> <farmId> [--apply]");
  console.log(
    `Database: ${new URL(process.env.DATABASE_URL ?? "postgres://unset").host} — ${apply ? "APPLY" : "dry run (rolled back)"}${keepNames ? ", names kept" : ""}`,
  );

  try {
    await db().$transaction(
      async (tx) => {
        for (const id of [a, b].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"farm:" + id}))`;
        const A = await tx.farm.findUniqueOrThrow({ where: { id: a } });
        const B = await tx.farm.findUniqueOrThrow({ where: { id: b } });
        const pa = slipPrefix(A);
        const pb = slipPrefix(B);
        for (const p of [pa, pb]) if (!/^[A-Z0-9]+$/.test(p)) throw new Error(`Unexpected prefix ${p}`);
        const usersA = await tx.user.findMany({ where: { farmId: a } });
        const usersB = await tx.user.findMany({ where: { farmId: b } });
        const renameName = (name: string, from: string, to: string) => name.split(from).join(to);
        // Every user of the farm: its name follows the code; the login named after the farm id ("aw04") takes the other's.
        const people = [
          ...usersA.map((u) => ({ u, farmId: a, name: renameName(u.name, A.code, B.code), username: u.username === a ? b : u.username })),
          ...usersB.map((u) => ({ u, farmId: b, name: renameName(u.name, B.code, A.code), username: u.username === b ? a : u.username })),
        ];
        const show = (farmId: string) => people.filter((p) => p.farmId === farmId).map((p) => `${p.u.username} "${p.u.name}"`).join(", ");
        console.log("Before:");
        console.log(`  ${a}: code ${A.code}, name "${A.name}", logins ${show(a)}, numbers ${pa}-…`);
        console.log(`  ${b}: code ${B.code}, name "${B.name}", logins ${show(b)}, numbers ${pb}-…`);
        const before = await snapshot(tx);

        // Farm code (unique) and name.
        await tx.farm.update({ where: { id: a }, data: { code: `~swap~${A.code}` } });
        await tx.farm.update({ where: { id: b }, data: { code: A.code, ...(keepNames ? {} : { name: A.name }) } });
        await tx.farm.update({ where: { id: a }, data: { code: B.code, ...(keepNames ? {} : { name: B.name }) } });
        // Logins (username unique) and names; both sign in again.
        for (const p of people) await tx.user.update({ where: { id: p.u.id }, data: { username: `~swap~${p.u.username}` } });
        for (const p of people) await tx.user.update({ where: { id: p.u.id }, data: { username: p.username, name: p.name } });
        await tx.session.deleteMany({ where: { userId: { in: people.map((p) => p.u.id) } } });

        // The audit log is append-only; this one relabel is the exception (trigger back on before commit).
        await tx.$executeRawUnsafe(`ALTER TABLE "AuditEntry" DISABLE TRIGGER audit_entry_append_only`);
        // Names on each farm's own records.
        for (const [table, col, farmCol] of NAME_COLUMNS) {
          for (const { farmId, u, name: to } of people) {
            const from = u.name;
            if (from === to) continue;
            await tx.$executeRawUnsafe(`UPDATE ${q(table)} SET ${q(col)} = $1 WHERE ${q(farmCol)} = $2 AND ${q(col)} = $3`, to, farmId, from);
          }
        }
        // System numbers, through a temporary prefix so no id clashes half-way.
        const changed: Record<string, number> = {};
        for (const [from, to] of [[pa, "SWAPTMPA"], [pb, "SWAPTMPB"], ["SWAPTMPA", pb], ["SWAPTMPB", pa]]) {
          for (const [table, col] of NUMBER_COLUMNS) {
            const n = await renamePrefix(tx, table, col, from, to);
            if (to === pa || to === pb) changed[`${table}.${col}`] = (changed[`${table}.${col}`] ?? 0) + n;
          }
        }
        await tx.$executeRawUnsafe(`ALTER TABLE "AuditEntry" ENABLE TRIGGER audit_entry_append_only`);
        for (const [f, from, to] of [[A, A.code, B.code], [B, B.code, A.code]] as const) {
          await tx.auditEntry.create({
            data: { at: nowStamp(), user: BY, farmId: f.id, action: "setup", recordId: f.id, recordNo: to, old: from, new: to, reason: reasonOf(keepNames) },
          });
        }

        // Checks: stock and row counts the same; each farm's numbers all carry its new code.
        const after = await snapshot(tx);
        if (after.stock !== before.stock) throw new Error("Stock changed — rolled back.");
        const countsBefore = JSON.parse(before.counts)[0];
        const countsAfter = JSON.parse(after.counts)[0];
        countsBefore.a = Number(countsBefore.a) + 2; // the two new audit entries
        if (json(countsBefore) !== json(countsAfter)) {
          throw new Error(`Row counts changed: ${JSON.stringify(countsBefore)} → ${JSON.stringify(countsAfter)}`);
        }
        const A2 = await tx.farm.findUniqueOrThrow({ where: { id: a } });
        const B2 = await tx.farm.findUniqueOrThrow({ where: { id: b } });
        for (const f of [A2, B2]) {
          const p = slipPrefix(f);
          const wrong =
            (await tx.slip.count({ where: { farmId: f.id, NOT: { id: { startsWith: `${p}-` } } } })) +
            (await tx.sisReturn.count({ where: { farmId: f.id, NOT: { id: { startsWith: `${p}-` } } } })) +
            (await tx.stockCount.count({ where: { farmId: f.id, NOT: { id: { startsWith: `${p}-` } } } }));
          if (wrong) throw new Error(`${wrong} records at ${f.id} don't start with ${p}- — rolled back.`);
        }
        const orphans = await tx.$queryRawUnsafe<{ n: bigint }[]>(
          `SELECT count(*) n FROM "Movement" m WHERE m."slipId" <> 'opening'
             AND NOT EXISTS (SELECT 1 FROM "Slip" s WHERE s.id = m."slipId")
             AND NOT EXISTS (SELECT 1 FROM "SisReturn" r WHERE r.id = m."slipId")
             AND NOT EXISTS (SELECT 1 FROM "StockCount" c WHERE c.id = m."slipId")`,
        );
        if (Number(orphans[0].n)) throw new Error(`${orphans[0].n} movements point at no record — rolled back.`);

        const showNew = (farmId: string) => people.filter((p) => p.farmId === farmId).map((p) => `${p.username} "${p.name}"`).join(", ");
        console.log("After:");
        console.log(`  ${a}: code ${A2.code}, name "${A2.name}", logins ${showNew(a)}, numbers ${slipPrefix(A2)}-…`);
        console.log(`  ${b}: code ${B2.code}, name "${B2.name}", logins ${showNew(b)}, numbers ${slipPrefix(B2)}-…`);
        console.log("Numbers rewritten:", Object.entries(changed).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(", ") || "none");
        console.log("Checks passed: stock per farm + item unchanged, row counts unchanged, every number matches its farm, no orphan movements.");
        if (!apply) throw new DryRun();
      },
      { timeout: 300_000, maxWait: 30_000 },
    );
    console.log("Committed.");
  } catch (e) {
    if (e instanceof DryRun) console.log("Dry run: rolled back. Add --apply to commit.");
    else throw e;
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db().$disconnect());
