// Business rules, tested straight on the server services against the test database (no browser).
// Same Zod schemas and messages the forms use. Each test works on its own throwaway farm (e2e/db.ts).
import { expect, test } from "@playwright/test";
import { ApiError } from "@/lib/api/errors";
import { addDays, today } from "@/lib/dates";
import { returnedPerLine } from "@/lib/slip-rules";
import { db } from "@/server/db";
import { cancelSlip, correctSlip, listCorrectionRequests, rejectCorrection, requestCorrection } from "@/server/services/corrections";
import { cancelReturn, listReturns, returnUnused } from "@/server/services/returns";
import { getReport } from "@/server/services/reports";
import { getStockCard } from "@/server/services/stock";
import { getSlipById, listSlips, receiveTransfer, saveDR, saveIGP, saveOGP, saveSIS } from "@/server/services/slips";
import { approveItemRequest, listItemRequests, rejectItemRequest, requestItem, saveItem } from "@/server/services/setup";
import { stock, testFarm, unique } from "./db";

// Saves without a seed time happen "now", so the slip date is today (any past date is allowed).
const base = () => ({ date: today(), time: "12:00", preparedBy: "Test" });
const key = () => unique("test");

async function errorOf(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    if (e instanceof ApiError) return { id: e.id, values: e.values };
    throw e;
  }
  return null;
}

test("seed has the real slips and never goes below zero", async () => {
  const nos = ["AW02-SIS-0203", "AW02-IGP-1662", "AW02-OGP-1366", "AWHATCHERY-OGP-0046"];
  expect((await db().slip.findMany({ where: { no: { in: nos } } })).map((s) => s.no).sort()).toEqual([...nos].sort());
  const negative = await db().movement.groupBy({
    by: ["farmId", "itemId"],
    _sum: { qtyIn: true, qtyOut: true },
  });
  for (const r of negative) expect((r._sum.qtyIn ?? 0) - (r._sum.qtyOut ?? 0), `${r.farmId} ${r.itemId}`).toBeGreaterThanOrEqual(-0.0005);
  const statuses = (await db().transfer.findMany({ where: { fromFarmId: { startsWith: "aw" } } })).map((t) => t.status);
  expect(statuses).toContain("short");
  expect(statuses.filter((x) => x === "in_transit").length).toBeGreaterThanOrEqual(2);
  expect(await db().auditEntry.count({ where: { action: "correct" } })).toBeGreaterThanOrEqual(1);
  expect(await db().slip.count({ where: { status: "cancelled" } })).toBeGreaterThanOrEqual(1);
  // One "Return unused" example: AW-01, 60 LTR diesel issued, 15 back.
  const seeded = await db().sisReturn.findMany({ where: { farmId: "aw01" }, include: { lines: true } });
  expect(seeded.map((r) => [r.farmId, r.lines[0].itemId, r.lines[0].qty])).toEqual([["aw01", "diesel", 15]]);
});

test("IGP raises stock by Qty Actual Received, numbers follow the farm's sequence", async () => {
  const farmId = await testFarm();
  const slip = await saveIGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(),
    source: { kind: "supplier", ms: "Test Supplier" },
    lines: [{ itemId: "nylon-rope", qtyChallan: 10, qtyReceived: 7 }],
  });
  expect(await stock(farmId, "nylon-rope")).toBe(7);
  expect(slip.no).toBe(`${farmId.toUpperCase()}-IGP-0001`);
  expect(await db().supplier.findUnique({ where: { name: "Test Supplier" } })).not.toBeNull();
});

test("the same save twice creates one slip", async () => {
  const farmId = await testFarm();
  const input = {
    ...base(), farmId, idempotencyKey: key(), paperNo: "IGP-9001",
    source: { kind: "supplier", ms: "X" },
    lines: [{ itemId: "gloves", qtyChallan: 5, qtyReceived: 5 }],
  };
  const a = await saveIGP(input);
  const b = await saveIGP(input);
  expect(b.id).toBe(a.id);
  expect(await db().slip.count({ where: { farmId } })).toBe(1);
  expect(await stock(farmId, "gloves")).toBe(5);
});

test("OGP and SIS can't take stock below zero — same message as the screen", async () => {
  const farmId = await testFarm({ drill: 3, diesel: 100 });
  const err = await errorOf(() =>
    saveOGP({
      ...base(), farmId, idempotencyKey: key(), paperNo: key(),
      to: { kind: "outside", ms: "Repair shop", reason: "repair" },
      lines: [{ itemId: "drill", qty: 4 }],
    }),
  );
  expect(err).toEqual({ id: "err.onlyInStock", values: { n: "3" } });

  // Two lines of the same item count together.
  const err2 = await errorOf(() =>
    saveSIS({
      ...base(), farmId, idempotencyKey: key(), paperNo: key(), shedRows: [],
      lines: [{ itemId: "diesel", qty: 100 }, { itemId: "diesel", qty: 1 }],
    }),
  );
  expect(err2?.id).toBe("err.onlyInStock");
});

test("decimals for any unit (client #21: 0.5 of a Qty item); nothing is saved when a rule fails", async () => {
  const farmId = await testFarm();
  await saveIGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(),
    source: { kind: "supplier", ms: "X" },
    lines: [{ itemId: "gloves", qtyChallan: 0.5, qtyReceived: 0.5 }],
  });
  expect(await stock(farmId, "gloves")).toBe(0.5);

  const other = await testFarm();
  const err = await errorOf(() =>
    saveIGP({
      ...base(), farmId: other, idempotencyKey: key(), paperNo: key(),
      source: { kind: "supplier", ms: "X" },
      lines: [{ itemId: "gloves", qtyChallan: 1, qtyReceived: 1 }, { itemId: "no-such-item", qtyChallan: 1, qtyReceived: 1 }],
    }),
  );
  expect(err?.id).toBe("err.pickItem");
  expect(await db().slip.count({ where: { farmId: other } })).toBe(0);
  expect(await db().counter.count({ where: { farmId: other } })).toBe(0);
});

test("transfer: OGP puts goods in transit, receiving can't exceed what was sent, shortfall marks it short", async () => {
  const from = await testFarm({ chips: 50 });
  const to = await testFarm();
  const ogp = await saveOGP({
    ...base(), farmId: from, idempotencyKey: key(), paperNo: key(),
    to: { kind: "farm", farmId: to }, lines: [{ itemId: "chips", qty: 10 }],
  });
  const transfer = () => db().transfer.findUniqueOrThrow({ where: { id: ogp.transferId! } });
  expect((await transfer()).status).toBe("in_transit");

  const tooMuch = await errorOf(() =>
    receiveTransfer({ ...base(), farmId: to, idempotencyKey: key(), paperNo: key(), transferId: ogp.transferId, lines: [{ qtyReceived: 11 }] }),
  );
  expect(tooMuch).toEqual({ id: "err.cannotReceiveMore", values: { n: "10" } });

  // Only the farm it was sent to can receive it.
  const wrongFarm = await errorOf(() =>
    receiveTransfer({ ...base(), farmId: from, idempotencyKey: key(), paperNo: key(), transferId: ogp.transferId, lines: [{ qtyReceived: 1 }] }),
  );
  expect(wrongFarm?.id).toBe("err.notFound");

  await receiveTransfer({ ...base(), farmId: to, idempotencyKey: key(), paperNo: key(), transferId: ogp.transferId, lines: [{ qtyReceived: 8 }] });
  expect((await transfer()).status).toBe("short");
  expect(await stock(to, "chips")).toBe(8);
  expect(await stock(from, "chips")).toBe(40);

  const cancel = await errorOf(() => cancelSlip({ slipId: ogp.id, reason: "x", by: "Admin" }));
  expect(cancel?.id).toBe("err.cannotCancelReceived");
});

test("edit changes the slip itself (same No., still saved); stock follows; the audit keeps before / after", async () => {
  const farmId = await testFarm({ gloves: 10 });
  const sis = await saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), shedRows: [], lines: [{ itemId: "gloves", qty: 4 }] });
  expect(await stock(farmId, "gloves")).toBe(6);
  const corrected = await correctSlip({ slipId: sis.id, lines: [{ index: 0, qty: 2 }], reason: "Typed 4", by: "Admin" });
  expect(await stock(farmId, "gloves")).toBe(8);
  expect(corrected).toMatchObject({ id: sis.id, no: sis.no, status: "saved", postedAt: sis.postedAt });
  expect(corrected.correctionOf).toBeUndefined();
  expect((await getSlipById(sis.id)).lines).toEqual([{ itemId: "gloves", qty: 2 }]);
  expect(await db().slip.count({ where: { no: { startsWith: `${sis.no}-C` } } })).toBe(0);
  // One movement for the slip, with the edited quantity (the stock card shows the slip once).
  expect(await db().movement.findMany({ where: { slipId: sis.id }, select: { qtyOut: true } })).toEqual([{ qtyOut: 2 }]);
  const log = await db().auditEntry.findFirst({ where: { farmId, action: "correct" } });
  expect(log).toMatchObject({ old: "4", new: "2", reason: "Typed 4", user: "Admin" });
});

test("cancel reverses the slip, and is refused when it would go below zero", async () => {
  const farmId = await testFarm({ "ball-pen": 5 });
  const igp = await saveIGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(),
    source: { kind: "supplier", ms: "X" }, lines: [{ itemId: "ball-pen", qtyChallan: 10, qtyReceived: 10 }],
  });
  await saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), shedRows: [], lines: [{ itemId: "ball-pen", qty: 15 }] });
  expect((await errorOf(() => cancelSlip({ slipId: igp.id, reason: "x", by: "Admin" })))?.id).toBe("err.wouldGoNegative");

  const other = await saveIGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(),
    source: { kind: "supplier", ms: "X" }, lines: [{ itemId: "gloves", qtyChallan: 3, qtyReceived: 3 }],
  });
  await cancelSlip({ slipId: other.id, reason: "Entered twice", by: "Admin" });
  expect(await stock(farmId, "gloves")).toBe(0);
  expect((await getSlipById(other.id)).status).toBe("cancelled");
});

test("slip date: today or any earlier date (previous months too), never in the future", async () => {
  const farmId = await testFarm({ gloves: 10 });
  const sis = (date: string) =>
    errorOf(() => saveSIS({ ...base(), date, farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "gloves", qty: 1 }] }));
  expect((await sis(addDays(today(), 1)))?.id).toBe("err.dateFuture");
  expect(await sis(addDays(today(), -31))).toBeNull();
  expect(await sis(addDays(today(), -400))).toBeNull();
  const saved = await db().slip.findFirstOrThrow({ where: { farmId }, orderBy: { no: "desc" } });
  expect(saved.date).toBe(addDays(today(), -400));
  expect(saved.postedAt.slice(0, 10)).toBe(today());
});

test("paper slip No.: required, and used once per farm and slip type", async () => {
  const farmId = await testFarm({ gloves: 10 });
  const otherFarm = await testFarm();
  const igp = (farm: string, paperNo: string) =>
    errorOf(() =>
      saveIGP({
        ...base(), farmId: farm, idempotencyKey: key(), paperNo,
        source: { kind: "supplier", ms: "X" }, lines: [{ itemId: "gloves", qtyChallan: 1, qtyReceived: 1 }],
      }),
    );
  expect((await igp(farmId, ""))?.id).toBe("err.enterPaperNo");
  expect(await igp(farmId, "IGP-7777")).toBeNull();
  expect(await igp(farmId, "igp-7777 ")).toEqual({ id: "err.paperNoUsed", values: { no: "igp-7777" } });
  expect(await igp(otherFarm, "IGP-7777")).toBeNull(); // another farm's book
  const sis = await errorOf(() =>
    saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: "IGP-7777", lines: [{ itemId: "gloves", qty: 1 }] }),
  );
  expect(sis).toBeNull(); // another slip type
  // The seed's SIS-203 at Patoki has paper No. SIS-0203.
  const dup = await errorOf(() =>
    saveSIS({ ...base(), farmId: "aw02", idempotencyKey: key(), paperNo: "SIS-0203", lines: [{ itemId: "gloves", qty: 1 }] }),
  );
  expect(dup?.id).toBe("err.paperNoUsed");
});

test("SIS: no feed rows needed, Ledger Folio typed per line; a correction keeps the paper No.", async () => {
  const farmId = await testFarm({ "feed-all": 100 });
  const sis = await saveSIS({
    ...base(), farmId, idempotencyKey: key(), paperNo: "SIS-5001",
    lines: [{ itemId: "feed-all", qty: 50, bags: 1, ledgerFolio: "23/4", purpose: "Shed 1" }],
  });
  expect(sis.shedRows).toEqual([]);
  expect(sis.lines[0].ledgerFolio).toBe("23/4");
  expect((await getSlipById(sis.id)).lines[0]).toEqual({ itemId: "feed-all", qty: 50, bags: 1, ledgerFolio: "23/4", purpose: "Shed 1" });
  const corrected = await correctSlip({ slipId: sis.id, lines: [{ index: 0, qty: 40 }], reason: "x", by: "Admin" });
  expect(corrected.paperNo).toBe("SIS-5001");
});

test("Feed All lines need Bags (whole number) next to the KG; other items never keep bags (client #26)", async () => {
  const farmId = await testFarm({ "feed-all": 5000, gloves: 10 });
  const igp = (lines: unknown[]) =>
    saveIGP({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), source: { kind: "supplier", ms: "Feed Mill" }, lines });

  const missing = await errorOf(() => igp([{ itemId: "feed-all", qtyChallan: 2500, qtyReceived: 2500 }]));
  expect(missing).toEqual({ id: "err.bagsRequired", values: undefined });
  const half = await errorOf(() => igp([{ itemId: "feed-all", qtyChallan: 2500, qtyReceived: 2500, bags: 49.5 }]));
  expect(half?.id).toBe("err.bagsWhole");
  const zero = await errorOf(() => igp([{ itemId: "feed-all", qtyChallan: 2500, qtyReceived: 2500, bags: 0 }]));
  expect(zero?.id).toBe("err.bagsRequired");

  const saved = await igp([
    { itemId: "feed-all", qtyChallan: 2500, qtyReceived: 2500, bags: 50 },
    { itemId: "gloves", qtyChallan: 5, qtyReceived: 5, bags: 3 },
  ]);
  expect(saved.lines.map((l) => l.bags)).toEqual([50, undefined]);
  expect((await getSlipById(saved.id)).lines.map((l) => l.bags)).toEqual([50, undefined]);
  expect(await stock(farmId, "feed-all")).toBe(7500); // stock stays in KG

  const ogpMissing = await errorOf(() =>
    saveOGP({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), to: { kind: "outside", ms: "X", reason: "other" }, lines: [{ itemId: "feed-all", qty: 100 }] }),
  );
  expect(ogpMissing?.id).toBe("err.bagsRequired");
  const sisMissing = await errorOf(() => saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "feed-all", qty: 100 }] }));
  expect(sisMissing?.id).toBe("err.bagsRequired");

  // A correction can fix the bags on a feed line.
  const corrected = await correctSlip({ slipId: saved.id, lines: [{ index: 0, qty: 2450, bags: 49 }], reason: "1 bag torn", by: "Admin" });
  expect(corrected.lines[0]).toMatchObject({ qtyReceived: 2450, bags: 49 });
});

test("Transfer of feed: Bags on the OGP, the receiving IGP types its own bags", async () => {
  const from = await testFarm({ "feed-all": 3000 });
  const to = await testFarm();
  const ogp = await saveOGP({
    ...base(), farmId: from, idempotencyKey: key(), paperNo: key(), to: { kind: "farm", farmId: to },
    lines: [{ itemId: "feed-all", qty: 1000, bags: 20 }],
  });
  const receive = (lines: unknown[]) => receiveTransfer({ ...base(), farmId: to, idempotencyKey: key(), paperNo: key(), transferId: ogp.transferId, lines });
  expect((await errorOf(() => receive([{ qtyReceived: 1000 }])))?.id).toBe("err.bagsRequired");
  const igp = await receive([{ qtyReceived: 950, bags: 19 }]);
  expect(igp.lines[0]).toMatchObject({ qtyChallan: 1000, qtyReceived: 950, bags: 19 });
});

test("IGP / OGP Remarks are optional, kept as typed (Urdu too), at most 200 characters", async () => {
  const farmId = await testFarm({ gloves: 10 });
  const igp = (remarks?: string) =>
    saveIGP({
      ...base(), farmId, idempotencyKey: key(), paperNo: key(),
      source: { kind: "supplier", ms: "X" },
      lines: [{ itemId: "gloves", qtyChallan: 5, qtyReceived: 5 }],
      remarks,
    });
  expect((await igp()).remarks).toBeUndefined();
  expect((await igp("  ")).remarks).toBeUndefined();
  const urdu = await igp(" 2 بوری پھٹی ہوئی ");
  expect(urdu.remarks).toBe("2 بوری پھٹی ہوئی");
  expect(await getSlipById(urdu.id)).toMatchObject({ remarks: "2 بوری پھٹی ہوئی" });
  expect((await errorOf(() => igp("x".repeat(201))))?.id).toBe("err.remarksTooLong");
  const ogp = await saveOGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(),
    to: { kind: "outside", ms: "Workshop", reason: "other" },
    lines: [{ itemId: "gloves", qty: 1 }],
    remarks: "Sample for the supplier",
  });
  expect(ogp.remarks).toBe("Sample for the supplier");
});

// ── Return unused (SIS) ──
function issueDiesel(farmId: string, qty: number) {
  return saveSIS({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(),
    lines: [{ itemId: "diesel", qty, purpose: "Generator" }, { itemId: "gloves", qty: 2 }],
  });
}
const giveBack = (sisId: string, lines: { lineIndex: number; qty: number }[], extra: object = {}) =>
  returnUnused({ sisId, date: today(), by: "Test", idempotencyKey: key(), lines, ...extra });

test("return unused: 1,000 issued, 200 back → stock +200, used 800; the SIS stays as issued", async () => {
  const farmId = await testFarm({ diesel: 2000, gloves: 10 });
  const sis = await issueDiesel(farmId, 1000);
  expect(await stock(farmId, "diesel")).toBe(1000);

  const r = await giveBack(sis.id, [{ lineIndex: 0, qty: 200 }], { remarks: "جنریٹر جلدی ٹھیک ہو گیا" });
  expect(r.no).toBe(`${sis.no}-R1`);
  expect(r.lines).toEqual([{ lineIndex: 0, itemId: "diesel", qty: 200 }]);
  expect(await stock(farmId, "diesel")).toBe(1200);
  const again = await getSlipById(sis.id);
  expect(again.lines[0]).toMatchObject({ qty: 1000 });
  expect(returnedPerLine(again, await listReturns(sis.id))).toEqual([200, 0]);
  expect(await db().auditEntry.findFirst({ where: { farmId, action: "return" } })).toMatchObject({ recordId: sis.id, recordNo: r.no });

  // Partial returns add up; more than is left is refused with the screen's words.
  await giveBack(sis.id, [{ lineIndex: 0, qty: 50 }]);
  expect(await errorOf(() => giveBack(sis.id, [{ lineIndex: 0, qty: 751 }]))).toEqual({ id: "err.onlyReturnable", values: { n: "750" } });
  expect((await errorOf(() => giveBack(sis.id, [])))?.id).toBe("err.noReturnQty");
  expect(await stock(farmId, "diesel")).toBe(1250);
});

test("return unused: date between the issue date and today; same save twice = one return; only on a saved SIS", async () => {
  const farmId = await testFarm({ diesel: 100, gloves: 10, chips: 5 });
  const sis = await issueDiesel(farmId, 10);
  expect((await errorOf(() => giveBack(sis.id, [{ lineIndex: 0, qty: 1 }], { date: addDays(today(), 1) })))?.id).toBe("err.dateFuture");
  expect((await errorOf(() => giveBack(sis.id, [{ lineIndex: 0, qty: 1 }], { date: addDays(today(), -1) })))?.id).toBe("err.returnBeforeIssue");

  const input = { sisId: sis.id, date: today(), by: "Test", idempotencyKey: key(), lines: [{ lineIndex: 0, qty: 3 }] };
  const a = await returnUnused(input);
  const b = await returnUnused(input);
  expect(b.id).toBe(a.id);
  expect(await db().sisReturn.count({ where: { sisId: sis.id } })).toBe(1);

  const igp = await saveIGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(),
    source: { kind: "supplier", ms: "X" }, lines: [{ itemId: "chips", qtyChallan: 1, qtyReceived: 1 }],
  });
  expect((await errorOf(() => giveBack(igp.id, [{ lineIndex: 0, qty: 1 }])))?.id).toBe("err.notFound");
  await cancelSlip({ slipId: sis.id, reason: "x", by: "Admin" });
  expect((await errorOf(() => giveBack(sis.id, [{ lineIndex: 0, qty: 1 }])))?.id).toBe("err.alreadyClosed");
});

test("return unused: admin cancels a return (never below zero); corrections and SIS cancel respect returns", async () => {
  const farmId = await testFarm({ diesel: 2000, gloves: 10 });
  const sis = await issueDiesel(farmId, 1000);
  const r = await giveBack(sis.id, [{ lineIndex: 0, qty: 200 }]);

  // Correction can't go below what came back; the correction keeps the SIS's returns.
  expect(await errorOf(() => correctSlip({ slipId: sis.id, lines: [{ index: 0, qty: 150 }], reason: "x", by: "Admin" }))).toEqual({
    id: "err.belowReturned",
    values: { n: "200" },
  });
  const corrected = await correctSlip({ slipId: sis.id, lines: [{ index: 0, qty: 900 }], reason: "x", by: "Admin" });
  expect(await stock(farmId, "diesel")).toBe(1300);
  expect(returnedPerLine(corrected, await listReturns(corrected.id))).toEqual([200, 0]);
  const r2 = await giveBack(corrected.id, [{ lineIndex: 0, qty: 100 }]);
  expect(r2.no).toBe(`${sis.no}-R2`);
  expect((await errorOf(() => giveBack(corrected.id, [{ lineIndex: 0, qty: 601 }])))?.values).toEqual({ n: "600" });

  // Cancel a return: stock back down, reason kept, can't cancel twice.
  expect((await errorOf(() => cancelReturn({ returnId: r2.id, reason: " ", by: "Admin" })))?.id).toBe("err.enterReason");
  await cancelReturn({ returnId: r2.id, reason: "Typed at the wrong slip", by: "Admin" });
  expect(await stock(farmId, "diesel")).toBe(1300);
  expect((await db().sisReturn.findUniqueOrThrow({ where: { id: r2.id } })).cancelReason).toBe("Typed at the wrong slip");
  expect((await errorOf(() => cancelReturn({ returnId: r2.id, reason: "x", by: "Admin" })))?.id).toBe("err.returnClosed");

  // Cancelling the SIS puts back only what was really used (900 − 200 = 700) and closes its returns.
  await cancelSlip({ slipId: corrected.id, reason: "Wrong farm", by: "Admin" });
  expect(await stock(farmId, "diesel")).toBe(2000);
  expect((await db().sisReturn.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("cancelled");
});

test("return unused: a cancelled return that would take stock below zero is refused", async () => {
  const farmId = await testFarm({ diesel: 40, gloves: 10 });
  const sis = await issueDiesel(farmId, 40);
  const r = await giveBack(sis.id, [{ lineIndex: 0, qty: 5 }]);
  await saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "diesel", qty: 5 }] });
  expect((await errorOf(() => cancelReturn({ returnId: r.id, reason: "x", by: "Admin" })))?.id).toBe("err.wouldGoNegative");
});

test("T02 / client #28: one item per name; the Stock in Store copy of a duplicate is the one kept", async () => {
  const names = (await db().item.findMany({ select: { name: true } })).map((i) => i.name.trim().toLowerCase());
  expect(names.length - new Set(names).size).toBe(0);
  const kept = await db().item.findMany({ where: { name: { in: ["Regulator", "Liquid Soap", "Thermameter Digital"], mode: "insensitive" } } });
  expect(kept.map((i) => i.category)).toEqual(["Stock in Store", "Stock in Store", "Stock in Store"]);
  expect(kept.find((i) => /liquid soap/i.test(i.name))?.unit).toBe("QTY");
});

test("T02: saving an item with a name already in the list is refused, whatever the case or spaces", async () => {
  const item = { nameUr: "ریگولیٹر", aliases: [], category: "Shed Items", unit: "QTY" as const, isFeed: false, active: true, by: "Admin" };
  expect((await errorOf(() => saveItem({ ...item, name: "Regulator" })))?.id).toBe("err.duplicateName");
  expect((await errorOf(() => saveItem({ ...item, name: "  REGULATOR " })))?.id).toBe("err.duplicateName");
  // The database refuses it too (two saves at once).
  await expect(db().item.create({ data: { id: unique("dup"), number: 999_000 + Math.floor(Math.random() * 999), name: " regulator", category: "Shed Items", unit: "QTY" } })).rejects.toThrow();
});

test("item request (client #30): not an item until approved; duplicates refused; approve creates it, reject needs a reason", async () => {
  const farmId = await testFarm();
  const name = unique("Zebra hose");
  const ask = (n = name) => requestItem({ name: n, nameUr: "", category: "Shed Items", unit: "QTY", farmId, requestedBy: "Farm" });

  const request = await ask();
  expect(request).toMatchObject({ status: "pending", farmId, name });
  expect(await db().item.count({ where: { name } })).toBe(0);
  expect((await errorOf(() => ask(name.toUpperCase())))?.id).toBe("err.alreadyRequested");
  expect((await errorOf(() => ask("Diesel Stock")))?.id).toBe("err.itemExists");
  expect((await errorOf(() => ask(" ")))?.id).toBe("err.required");

  // The Admin's edits win; Urdu is required to add it, like any item.
  const final = { name: `${name} 1"`, nameUr: "", aliases: [], category: "Shed Items", unit: "ROLL" as const, isFeed: false, active: true };
  expect((await errorOf(() => approveItemRequest({ requestId: request.id, item: final, by: "Admin" })))?.id).toBe("err.required");
  const item = await approveItemRequest({ requestId: request.id, item: { ...final, nameUr: "زیبرا پائپ" }, by: "Admin" });
  expect(item).toMatchObject({ name: final.name, unit: "ROLL", active: true });
  expect((await listItemRequests({ farmId }))[0]).toMatchObject({ status: "approved", itemId: item.id });
  expect((await errorOf(() => approveItemRequest({ requestId: request.id, item: final, by: "Admin" })))?.id).toBe("err.notFound");

  const other = await ask(unique("Odd thing"));
  expect((await errorOf(() => rejectItemRequest({ requestId: other.id, note: " ", by: "Admin" })))?.id).toBe("err.enterReason");
  expect(await rejectItemRequest({ requestId: other.id, note: "Use Nylon Rope", by: "Admin" })).toMatchObject({ status: "rejected", note: "Use Nylon Rope" });
  expect(await db().auditEntry.count({ where: { farmId, action: { in: ["request_item", "approve_item", "reject_item"] } } })).toBe(4);
});

// ── Daily Report (T07) ──

const EGGS = "eggs";
const HATCHING = "hatching-eggs";
const MARKET = "market-eggs";
const DISCARDED = "discarded-eggs";
const GATTA = "egg-tray";
const PLASTIC = "plastic-tray";
const BOX = "eggs-box";
const BAGS = "gunny-bag"; // Empty Bags, item No. 1034
const dr = (farmId: string, counts: Record<string, number>, extra: Record<string, unknown> = {}) =>
  saveDR({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), ...counts, ...extra });

test("Daily Report: Eggs into stock = Total − Hatching − Market − Discarded, Hatching / Market / Discarded Eggs into stock too, numbered AW…-DR-0001", async () => {
  const farmId = await testFarm();
  const slip = await dr(farmId, { eggsReceived: 10000, hatchingEggs: 8000, marketEggs: 1200, discardedEggs: 50, gattaTray: 340, plasticTray: 12, eggsBox: 23, emptyBags: 15 });
  expect(slip.no).toBe(`${farmId.toUpperCase()}-DR-0001`);
  expect(slip.lines).toEqual([
    { itemId: EGGS, qty: 750 },
    { itemId: HATCHING, qty: 8000 },
    { itemId: MARKET, qty: 1200 },
    { itemId: DISCARDED, qty: 50 },
    { itemId: GATTA, qty: 340 },
    { itemId: PLASTIC, qty: 12 },
    { itemId: BOX, qty: 23 },
    { itemId: BAGS, qty: 15 },
  ]);
  expect(await stock(farmId, EGGS)).toBe(750);
  expect(await stock(farmId, BAGS)).toBe(15);
  expect(await stock(farmId, HATCHING)).toBe(8000);
  expect(await stock(farmId, MARKET)).toBe(1200);
  expect(await stock(farmId, DISCARDED)).toBe(50);
  const moves = await db().movement.findMany({ where: { farmId } });
  expect(moves.map((m) => [m.itemId, m.qtyIn, m.qtyOut]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
    [DISCARDED, 50, 0],
    [GATTA, 340, 0],
    [EGGS, 750, 0],
    [BOX, 23, 0],
    [BAGS, 15, 0],
    [HATCHING, 8000, 0],
    [MARKET, 1200, 0],
    [PLASTIC, 12, 0],
  ]);
  // Everything typed is kept on the report, and it reads back the same.
  const back = await getSlipById(slip.id);
  expect(back).toMatchObject({ type: "DR", eggsReceived: 10000, hatchingEggs: 8000, marketEggs: 1200, discardedEggs: 50, gattaTray: 340, plasticTray: 12, eggsBox: 23, emptyBags: 15 });
  expect(await db().auditEntry.count({ where: { recordId: slip.id, action: "save" } })).toBe(1);
});

test("Daily Report: Gatta Tray, Plastic Tray and Eggs Box go into stock as typed; a count of 0 = no movement", async () => {
  const farmId = await testFarm({ "egg-tray": 5 });
  const slip = await dr(farmId, { eggsReceived: 500, hatchingEggs: 400, marketEggs: 100, discardedEggs: 0, gattaTray: 900, plasticTray: 70, eggsBox: 40 });
  expect(slip.lines).toEqual([
    { itemId: HATCHING, qty: 400 },
    { itemId: MARKET, qty: 100 },
    { itemId: GATTA, qty: 900 },
    { itemId: PLASTIC, qty: 70 },
    { itemId: BOX, qty: 40 },
  ]);
  expect(await db().movement.count({ where: { farmId, slipId: slip.id } })).toBe(5);
  // Only trays typed: just those move; nothing typed → no movement at all.
  const traysOnly = await dr(farmId, { eggsReceived: 0, gattaTray: 4 }, { date: addDays(today(), -1) });
  expect(traysOnly.lines).toEqual([{ itemId: GATTA, qty: 4 }]);
  const none = await dr(farmId, { eggsReceived: 0 }, { date: addDays(today(), -2) });
  expect(none.lines).toEqual([]);
  expect(await db().movement.count({ where: { farmId, slipId: none.id } })).toBe(0);
  // Gatta Tray adds to what the farm already had (same item No. 1687, history kept).
  expect(await stock(farmId, GATTA)).toBe(5 + 900 + 4);
  expect(await stock(farmId, PLASTIC)).toBe(70);
  expect(await stock(farmId, BOX)).toBe(40);
  expect(await stock(farmId, EGGS)).toBe(0);
  expect(await stock(farmId, HATCHING)).toBe(400);
  expect(await stock(farmId, MARKET)).toBe(100);
});

test("Daily Report: Hatching + Market + Discarded more than Total is refused, nothing saved", async () => {
  const farmId = await testFarm();
  const err = await errorOf(() => dr(farmId, { eggsReceived: 1000, hatchingEggs: 600, marketEggs: 300, discardedEggs: 101 }));
  expect(err).toEqual({ id: "err.drEggsOver", values: { n: "1,001", total: "1,000" } });
  expect(await db().slip.count({ where: { farmId } })).toBe(0);
  // Whole numbers ≥ 0 only; Total is required, the rest default to 0.
  expect((await errorOf(() => dr(farmId, { eggsReceived: 10.5 })))?.id).toBe("err.drWhole");
  expect((await errorOf(() => dr(farmId, { eggsReceived: 10, plasticTray: -1 })))?.id).toBe("err.zeroOrMore");
  expect((await errorOf(() => dr(farmId, { hatchingEggs: 1 })))?.id).toBe("err.required");
  const ok = await dr(farmId, { eggsReceived: 30 });
  expect(ok).toMatchObject({ hatchingEggs: 0, marketEggs: 0, discardedEggs: 0, gattaTray: 0, plasticTray: 0, eggsBox: 0 });
  expect(await stock(farmId, EGGS)).toBe(30);
});

test("Daily Report: one per farm per date — a second one is refused until the first is cancelled", async () => {
  const farmId = await testFarm();
  const first = await dr(farmId, { eggsReceived: 100, marketEggs: 40, hatchingEggs: 10, discardedEggs: 0 }, { paperNo: "DR-0007" });
  const err = await errorOf(() => dr(farmId, { eggsReceived: 50 }));
  expect(err?.id).toBe("err.drDateUsed");
  expect(err?.values?.no).toBe("DR-0007");
  // Another date is fine; another farm on the same date too.
  await dr(farmId, { eggsReceived: 50 }, { date: addDays(today(), -1) });
  await dr(await testFarm(), { eggsReceived: 50 });
  // Admin cancels the first: its eggs come back out of stock, and the date is free again.
  expect(await stock(farmId, EGGS)).toBe(100);
  expect(await stock(farmId, HATCHING)).toBe(10);
  expect(await stock(farmId, MARKET)).toBe(40);
  await cancelSlip({ slipId: first.id, reason: "Wrong counts", by: "Admin" });
  expect(await stock(farmId, EGGS)).toBe(50);
  expect(await stock(farmId, HATCHING)).toBe(0);
  expect(await stock(farmId, MARKET)).toBe(0);
  await dr(farmId, { eggsReceived: 80 });
  expect(await stock(farmId, EGGS)).toBe(130);
});

test("Current Assets items exist once each — Gatta Tray reused and moved, the migrations add nothing a second time", async () => {
  const names = ["Eggs", "Gatta Tray", "Plastic Tray", "Eggs Box", "Hatching Eggs", "Market Eggs", "Discarded Eggs"];
  const rows = await db().$queryRaw<{ name: string; category: string; n: bigint }[]>`
    SELECT min(name) AS name, min(category) AS category, count(*) AS n FROM "Item"
    WHERE lower(btrim(name)) IN ('eggs', 'gatta tray', 'plastic tray', 'eggs box', 'hatching eggs', 'market eggs', 'discarded eggs') GROUP BY lower(btrim(name))`;
  expect(rows.map((r) => r.name).sort()).toEqual([...names].sort());
  for (const r of rows) expect(Number(r.n), r.name).toBe(1);
  // All in Current Assets; Gatta Tray is the client's own item (No. 1687, moved from Packing Material), not a copy.
  for (const name of names) expect(rows.find((r) => r.name === name)?.category, name).toBe("Current Assets");
  expect((await db().item.findUnique({ where: { id: GATTA } }))?.number).toBe(1687);
  // The migration's insert is safe to run on a database that already has them (live): 0 rows.
  const fs = await import("node:fs");
  for (const m of ["20261128000002_daily_report", "20261203000000_hatching_eggs_item", "20261209000001_market_discarded_eggs_items"]) {
    const sql = fs.readFileSync(`prisma/migrations/${m}/migration.sql`, "utf8");
    const insert = sql.slice(sql.indexOf('INSERT INTO "Item"')).trim().replace(/;$/, "");
    expect(await db().$executeRawUnsafe(insert), m).toBe(0);
  }
  // Moving Gatta Tray again changes nothing (no second audit row either).
  const move = fs.readFileSync("prisma/migrations/20261209000002_gatta_tray_current_assets/migration.sql", "utf8");
  for (const stmt of move.replace(/^--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean)) {
    expect(await db().$executeRawUnsafe(stmt)).toBe(0);
  }
});


// ── T09: a missed item on a saved slip, and Daily Report counts ──

test("Correct adds a missed item as a new line: stock moves for it only, the old lines stay", async () => {
  const farmId = await testFarm({ gloves: 3 });
  const igp = await saveIGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(), source: { kind: "supplier", ms: "X" },
    lines: [{ itemId: "drill", qtyChallan: 2, qtyReceived: 2 }],
  });
  const corrected = await correctSlip({ slipId: igp.id, lines: [], add: [{ itemId: "nylon-rope", qty: 5 }], reason: "Rope missed", by: "Admin" });
  expect(corrected.no).toBe(igp.no);
  expect(corrected.lines).toEqual([
    { itemId: "drill", qtyChallan: 2, qtyReceived: 2 },
    { itemId: "nylon-rope", qtyChallan: 5, qtyReceived: 5 },
  ]);
  expect(await stock(farmId, "drill")).toBe(2);
  expect(await stock(farmId, "nylon-rope")).toBe(5);
  expect((await getSlipById(igp.id)).lines).toHaveLength(2);

  // OGP / SIS: the added line takes stock out, and can't take it below 0.
  const ogp = await saveOGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(), to: { kind: "outside", ms: "Shop", reason: "repair" },
    lines: [{ itemId: "drill", qty: 1 }],
  });
  const tooMany = await errorOf(() => correctSlip({ slipId: ogp.id, lines: [], add: [{ itemId: "gloves", qty: 4 }], reason: "x", by: "Admin" }));
  expect(tooMany?.id).toBe("err.wouldGoNegative");
  await correctSlip({ slipId: ogp.id, lines: [{ index: 0, qty: 2 }], add: [{ itemId: "gloves", qty: 3 }], reason: "x", by: "Admin" });
  expect(await stock(farmId, "drill")).toBe(0);
  expect(await stock(farmId, "gloves")).toBe(0);
});

test("Correct: an added item can't already be on the slip, needs a quantity, and Bags for feed; nothing changed is refused", async () => {
  const farmId = await testFarm({ drill: 5, "feed-all": 1000 });
  const sis = await saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "drill", qty: 1 }] });
  const fix = (add: { itemId: string; qty: number; bags?: number }[]) => errorOf(() => correctSlip({ slipId: sis.id, lines: [], add, reason: "x", by: "Admin" }));
  expect(await fix([{ itemId: "drill", qty: 1 }])).toEqual({ id: "err.itemOnSlip", values: { item: "Drill Machine" } });
  expect((await fix([{ itemId: "gloves", qty: 0 }]))?.id).toBe("err.qtyAboveZero");
  expect((await fix([{ itemId: "feed-all", qty: 50 }]))?.id).toBe("err.bagsRequired");
  expect((await fix([{ itemId: "no-such-item", qty: 1 }]))?.id).toBe("err.notFound");
  expect((await fix([]))?.id).toBe("detail.noChange");
  const ok = await correctSlip({ slipId: sis.id, lines: [], add: [{ itemId: "feed-all", qty: 50, bags: 1 }], reason: "Feed missed", by: "Admin" });
  expect(ok.lines[1]).toEqual({ itemId: "feed-all", qty: 50, bags: 1 });
  expect(await stock(farmId, "feed-all")).toBe(950);
});

test("Correct: a received transfer's IGP can't get new lines; an in-transit OGP can, and the farm receives it", async () => {
  const from = await testFarm({ chips: 50, gloves: 10 });
  const to = await testFarm();
  const ogp = await saveOGP({ ...base(), farmId: from, idempotencyKey: key(), paperNo: key(), to: { kind: "farm", farmId: to }, lines: [{ itemId: "chips", qty: 10 }] });
  await correctSlip({ slipId: ogp.id, lines: [], add: [{ itemId: "gloves", qty: 4 }], reason: "Gloves sent too", by: "Admin" });
  expect(await stock(from, "gloves")).toBe(6);
  const igp = await receiveTransfer({
    ...base(), farmId: to, idempotencyKey: key(), paperNo: key(), transferId: ogp.transferId, lines: [{ qtyReceived: 10 }, { qtyReceived: 4 }],
  });
  expect(igp.lines.map((l) => l.itemId)).toEqual(["chips", "gloves"]);
  const err = await errorOf(() => correctSlip({ slipId: igp.id, lines: [], add: [{ itemId: "drill", qty: 1 }], reason: "x", by: "Admin" }));
  expect(err?.id).toBe("err.addNotOnTransfer");
});

test("Request correction: the farm asks for a missed item, the Admin's correction adds it and closes the request", async () => {
  const farmId = await testFarm({ drill: 5 });
  const sis = await saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "drill", qty: 1 }] });
  const ask = (extra: Record<string, unknown>) =>
    requestCorrection({ slipId: sis.id, reason: "Forgot it", requestedBy: "Farm", ...extra } as Parameters<typeof requestCorrection>[0]);
  expect((await errorOf(() => ask({ itemId: "drill", requestedQty: 1 })))?.id).toBe("err.itemOnSlip");
  expect((await errorOf(() => ask({ itemId: "gloves", requestedQty: 0 })))?.id).toBe("err.qtyAboveZero");
  const request = await ask({ itemId: "gloves", requestedQty: 2 });
  expect(request).toMatchObject({ kind: "add", itemId: "gloves", requestedQty: 2, status: "open" });
  expect(request.lineIndex).toBeUndefined();

  // Still works the old way: a line's right quantity.
  const qty = await ask({ lineIndex: 0, requestedQty: 2 });
  expect(qty).toMatchObject({ kind: "qty", lineIndex: 0, requestedQty: 2 });
  await rejectCorrection({ requestId: qty.id, note: "One at a time", by: "Admin" });

  await db().movement.create({ data: { farmId, itemId: "gloves", slipId: "opening", date: "2026-01-01", qtyIn: 2, qtyOut: 0 } });
  const corrected = await correctSlip({ slipId: sis.id, lines: [], add: [{ itemId: "gloves", qty: 2 }], reason: request.reason, by: "Admin", requestId: request.id });
  expect(corrected.lines.map((l) => l.itemId)).toEqual(["drill", "gloves"]);
  expect(await stock(farmId, "gloves")).toBe(0);
  const after = (await listCorrectionRequests({ farmId })).find((r) => r.id === request.id);
  expect(after).toMatchObject({ status: "approved", correctionId: corrected.id });
});

test("Daily Report correction: counts change, every stock line moves by the difference", async () => {
  const farmId = await testFarm();
  const first = await dr(farmId, { eggsReceived: 1000, marketEggs: 200, discardedEggs: 10 });
  expect(await stock(farmId, EGGS)).toBe(790);
  expect(await stock(farmId, HATCHING)).toBe(0);

  const fix = (counts: Record<string, number>) =>
    correctSlip({ slipId: first.id, lines: [], counts: { ...countsOf(first), ...counts } as never, reason: "Miscounted", by: "Admin" });
  // Same rules and messages as the form.
  expect((await errorOf(() => fix({ marketEggs: 2000 })))?.id).toBe("err.drEggsOver");
  expect((await errorOf(() => fix({ gattaTray: 1.5 })))?.id).toBe("err.drWhole");
  expect((await errorOf(() => fix({})))?.id).toBe("detail.noChange");
  // Line edits / added items don't apply to a Daily Report.
  expect((await errorOf(() => correctSlip({ slipId: first.id, lines: [], add: [{ itemId: "drill", qty: 1 }], reason: "x", by: "Admin" })))?.id).toBe("detail.noChange");

  // Hatching 0 → 300: a Hatching Eggs line appears; Eggs go down by the same 300.
  const corrected = await fix({ hatchingEggs: 300, gattaTray: 40 });
  expect(corrected).toMatchObject({ type: "DR", hatchingEggs: 300, gattaTray: 40, no: first.no, status: "saved" });
  expect(corrected.lines).toEqual(expect.arrayContaining([{ itemId: EGGS, qty: 490 }, { itemId: HATCHING, qty: 300 }]));
  expect(await stock(farmId, EGGS)).toBe(490);
  expect(await stock(farmId, HATCHING)).toBe(300);
  expect(await stock(farmId, "egg-tray")).toBe(40); // Gatta Tray: trays go into stock too, so their correction moves it
  expect(await stock(farmId, "market-eggs")).toBe(200); // unchanged count, unchanged stock
  expect(await getSlipById(first.id)).toMatchObject({ hatchingEggs: 300 });

  // A second correction, and a cancel, still add up.
  const again = await correctSlip({ slipId: corrected.id, lines: [], counts: { ...countsOf(corrected), hatchingEggs: 0 } as never, reason: "x", by: "Admin" });
  expect(again.lines.find((l) => l.itemId === HATCHING)).toBeUndefined();
  expect(again.lines).toContainEqual({ itemId: EGGS, qty: 790 });
  expect(await stock(farmId, EGGS)).toBe(790);
  expect(await stock(farmId, HATCHING)).toBe(0);
  await cancelSlip({ slipId: again.id, reason: "x", by: "Admin" });
  expect(await stock(farmId, EGGS)).toBe(0);
});

test("Daily Report: the farm requests new counts; checked like the form", async () => {
  const farmId = await testFarm();
  const report = await dr(farmId, { eggsReceived: 500 });
  const ask = (counts: Record<string, number>) => requestCorrection({ slipId: report.id, counts: { ...countsOf(report), ...counts } as never, reason: "Typed wrong", requestedBy: "Farm" });
  expect((await errorOf(() => ask({ hatchingEggs: 600 })))?.id).toBe("err.drEggsOver");
  expect((await errorOf(() => ask({})))?.id).toBe("detail.noChange");
  const request = await ask({ eggsReceived: 520 });
  expect(request).toMatchObject({ kind: "dr", drCounts: { eggsReceived: 520, hatchingEggs: 0 }, status: "open" });
  const corrected = await correctSlip({ slipId: report.id, lines: [], counts: request.drCounts, reason: request.reason, by: "Admin", requestId: request.id });
  expect(await stock(farmId, EGGS)).toBe(520);
  expect((await listCorrectionRequests({ farmId })).find((r) => r.id === request.id)).toMatchObject({ status: "approved", correctionId: corrected.id });
});

function countsOf(slip: object) {
  const keys = ["eggsReceived", "hatchingEggs", "marketEggs", "discardedEggs", "gattaTray", "plasticTray", "eggsBox", "emptyBags"];
  return Object.fromEntries(keys.map((k) => [k, (slip as Record<string, unknown>)[k]]));
}

// ── T10: a line taken off a saved slip ──

test("Correct removes a line: its stock goes back, the other lines stay; edits and removals together", async () => {
  const farmId = await testFarm({ drill: 5, gloves: 10, chips: 20 });
  const sis = await saveSIS({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(),
    lines: [{ itemId: "drill", qty: 1 }, { itemId: "gloves", qty: 4 }, { itemId: "chips", qty: 5 }],
  });
  const corrected = await correctSlip({ slipId: sis.id, lines: [{ index: 2, qty: 3 }], remove: [1], reason: "Gloves typed by mistake", by: "Admin" });
  expect(corrected.lines).toEqual([{ itemId: "drill", qty: 1 }, { itemId: "chips", qty: 3 }]);
  expect(await stock(farmId, "gloves")).toBe(10);
  expect(await stock(farmId, "chips")).toBe(17);
  expect(await stock(farmId, "drill")).toBe(4);

  // An IGP's removed line takes its stock out again, never below 0.
  const igp = await saveIGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(), source: { kind: "supplier", ms: "X" },
    lines: [{ itemId: "drill", qtyChallan: 1, qtyReceived: 1 }, { itemId: "nylon-rope", qtyChallan: 3, qtyReceived: 3 }],
  });
  await saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "nylon-rope", qty: 2 }] });
  const negative = await errorOf(() => correctSlip({ slipId: igp.id, lines: [], remove: [1], reason: "x", by: "Admin" }));
  expect(negative?.id).toBe("err.wouldGoNegative");
});

test("Correct remove: one line must stay, no line numbers out of range, not on an SIS with returns or a received transfer's IGP", async () => {
  const farmId = await testFarm({ drill: 5, gloves: 10 });
  const sis = await saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "drill", qty: 1 }, { itemId: "gloves", qty: 2 }] });
  const fix = (slipId: string, remove: number[]) => errorOf(() => correctSlip({ slipId, lines: [], remove, reason: "x", by: "Admin" }));
  expect((await fix(sis.id, [0, 1]))?.id).toBe("err.removeLastLine");
  expect((await fix(sis.id, [5]))?.id).toBe("err.notFound");
  await returnUnused({ sisId: sis.id, date: today(), by: "Test", idempotencyKey: key(), lines: [{ lineIndex: 1, qty: 1 }] });
  expect((await fix(sis.id, [0]))?.id).toBe("err.removeHasReturns");

  const to = await testFarm();
  const ogp = await saveOGP({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), to: { kind: "farm", farmId: to }, lines: [{ itemId: "drill", qty: 1 }, { itemId: "gloves", qty: 1 }] });
  const igp = await receiveTransfer({ ...base(), farmId: to, idempotencyKey: key(), paperNo: key(), transferId: ogp.transferId, lines: [{ qtyReceived: 1 }, { qtyReceived: 1 }] });
  expect((await fix(igp.id, [1]))?.id).toBe("err.addNotOnTransfer");
});

test("Request correction: the farm asks to take a line off; the Admin's correction removes it and closes the request", async () => {
  const farmId = await testFarm({ drill: 5, gloves: 10 });
  const sis = await saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "drill", qty: 1 }, { itemId: "gloves", qty: 2 }] });
  const ask = (lineIndex: number) => requestCorrection({ slipId: sis.id, lineIndex, remove: true, reason: "Entered twice", requestedBy: "Farm" });
  expect((await errorOf(() => ask(7)))?.id).toBe("err.notFound");
  const request = await ask(1);
  expect(request).toMatchObject({ kind: "remove", lineIndex: 1, status: "open" });
  const corrected = await correctSlip({ slipId: sis.id, lines: [], remove: [1], reason: request.reason, by: "Admin", requestId: request.id });
  expect(corrected.lines).toEqual([{ itemId: "drill", qty: 1 }]);
  expect(await stock(farmId, "gloves")).toBe(10);
  expect((await listCorrectionRequests({ farmId })).find((r) => r.id === request.id)).toMatchObject({ status: "approved" });
});

// ── T11: the Admin edits every field of a saved slip ──

test("Correct edits header fields (No., Truck, M/s, Remarks…) and line fields; stock unchanged; a used No. is refused", async () => {
  const farmId = await testFarm();
  const other = await saveIGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: `IGP-${key()}`, source: { kind: "supplier", ms: "X" }, lines: [{ itemId: "drill", qtyChallan: 1, qtyReceived: 1 }],
  });
  const igp = await saveIGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(), source: { kind: "supplier", ms: "Old Traders" }, truckNo: "LES-1",
    lines: [{ itemId: "drill", qtyChallan: 2, qtyReceived: 2 }],
  });
  const fix = (extra: object) => errorOf(() => correctSlip({ slipId: igp.id, lines: [], reason: "x", by: "Admin", ...extra }));
  expect((await fix({ header: { truckNo: "LES-1" } }))?.id).toBe("detail.noChange");
  expect((await fix({ header: { paperNo: other.paperNo } }))?.id).toBe("err.paperNoUsed");
  expect((await fix({ header: { paperNo: " " } }))?.id).toBe("err.enterPaperNo");
  expect((await fix({ header: { ms: "" } }))?.id).toBe("err.enterMs");
  expect((await fix({ header: { remarks: "x".repeat(201) } }))?.id).toBe("err.remarksTooLong");

  const newNo = `IGP-${key()}`;
  const corrected = await correctSlip({
    slipId: igp.id,
    lines: [{ index: 0, qty: 2, qtyChallan: 3, weightKg: 12.5 }],
    header: { paperNo: newNo, truckNo: "LES-2", driverName: "Aslam", challanDate: "2026-01-05", sourceKind: "other", ms: "New Traders", remarks: "ٹھیک کیا" },
    reason: "Typed wrong",
    by: "Admin",
  });
  expect(corrected).toMatchObject({
    paperNo: newNo, truckNo: "LES-2", driverName: "Aslam", challanDate: "2026-01-05", remarks: "ٹھیک کیا", source: { kind: "other", ms: "New Traders" },
    lines: [{ itemId: "drill", qtyChallan: 3, qtyReceived: 2, weightKg: 12.5 }],
  });
  expect(await stock(farmId, "drill")).toBe(3);
  // "" clears a field; the new No. can't be used by another slip.
  const cleared = await correctSlip({ slipId: corrected.id, lines: [{ index: 0, qty: 2, weightKg: null }], header: { truckNo: "" }, reason: "x", by: "Admin" });
  expect(cleared).not.toHaveProperty("truckNo");
  expect(cleared.lines[0]).not.toHaveProperty("weightKg");
  const reuse = await errorOf(() =>
    saveIGP({ ...base(), farmId, idempotencyKey: key(), paperNo: newNo, source: { kind: "supplier", ms: "X" }, lines: [{ itemId: "drill", qtyChallan: 1, qtyReceived: 1 }] }),
  );
  expect(reuse?.id).toBe("err.paperNoUsed");

  // SIS: Ledger Folio and Purpose of Use.
  const sis = await saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "drill", qty: 1, purpose: "Repair" }] });
  const s2 = await correctSlip({ slipId: sis.id, lines: [{ index: 0, qty: 1, ledgerFolio: "45", purpose: "Shed 2 repair" }], reason: "x", by: "Admin" });
  expect(s2.lines[0]).toEqual({ itemId: "drill", qty: 1, ledgerFolio: "45", purpose: "Shed 2 repair" });
});

test("Correct changes the date: stock leaves the old date and comes in on the new one; never ahead of today", async () => {
  const farmId = await testFarm({ gloves: 10 });
  const sis = await saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "gloves", qty: 4 }] });
  const fix = (date: string) => errorOf(() => correctSlip({ slipId: sis.id, lines: [], header: { date }, reason: "x", by: "Admin" }));
  expect((await fix(addDays(today(), 1)))?.id).toBe("err.dateFuture");
  const earlier = addDays(today(), -3);
  const corrected = await correctSlip({ slipId: sis.id, lines: [{ index: 0, qty: 3 }], header: { date: earlier }, reason: "Wrong date", by: "Admin" });
  expect(corrected.date).toBe(earlier);
  expect(await stock(farmId, "gloves")).toBe(7);
  const byDate = await db().movement.groupBy({ by: ["date"], where: { farmId, itemId: "gloves", slipId: { not: "opening" } }, _sum: { qtyIn: true, qtyOut: true } });
  const net = Object.fromEntries(byDate.map((r) => [r.date, (r._sum.qtyIn ?? 0) - (r._sum.qtyOut ?? 0)]));
  expect(net).toEqual({ [earlier]: -3 }); // the slip's movement moved to the new date

  // An SIS with a return can't move after the return's date.
  const sis2 = await saveSIS({ ...base(), date: addDays(today(), -5), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "gloves", qty: 2 }] });
  await returnUnused({ sisId: sis2.id, date: addDays(today(), -4), by: "Test", idempotencyKey: key(), lines: [{ lineIndex: 0, qty: 1 }] });
  const late = await errorOf(() => correctSlip({ slipId: sis2.id, lines: [], header: { date: addDays(today(), -1) }, reason: "x", by: "Admin" }));
  expect(late?.id).toBe("err.returnBeforeIssue");
});

test("Correct a Daily Report's date: refused onto another report's date; the old date is free again", async () => {
  const farmId = await testFarm();
  const d1 = addDays(today(), -2);
  const d2 = addDays(today(), -1);
  const a = await dr(farmId, { eggsReceived: 100 }, { date: d1 });
  await dr(farmId, { eggsReceived: 50 }, { date: d2 });
  const clash = await errorOf(() => correctSlip({ slipId: a.id, lines: [], header: { date: d2 }, reason: "x", by: "Admin" }));
  expect(clash?.id).toBe("err.drDateUsed");
  const moved = await correctSlip({ slipId: a.id, lines: [], header: { date: addDays(today(), -3), remarks: "Date fixed" }, reason: "x", by: "Admin" });
  expect(moved).toMatchObject({ date: addDays(today(), -3), remarks: "Date fixed", eggsReceived: 100 });
  const again = await dr(farmId, { eggsReceived: 10 }, { date: d1 });
  expect(again.date).toBe(d1);
});

// ── Empty Bags on the Daily Report (10 Dec 2026) ──

test.describe.serial("Empty Bag (No. 1971 on live)", () => {
  test("Empty Bags migration: removes the stray never-used \"Empty Bag\", keeps a used one; re-runs as nothing", async () => {
    const fs = await import("node:fs");
    // The live stray is No. 1971; here that is Eggs, so the test runs the same SQL on a stand-in number.
    const sql = fs
      .readFileSync("prisma/migrations/20261210000000_dr_empty_bags/migration.sql", "utf8")
      .replace('"number" = 1971', '"number" IN (99971, 99972)');
    const run = async () => {
      const delete_ = sql.slice(sql.indexOf("BEGIN;") + "BEGIN;".length, sql.indexOf("COMMIT;"));
      await db().$transaction(async (tx) => {
        for (const stmt of delete_.replace(/^--.*$/gm, "").split(";").map((x) => x.trim()).filter(Boolean)) await tx.$executeRawUnsafe(stmt);
      });
    };
    // Never used → removed, with one audit row; running it again finds nothing.
    const stray = await db().item.create({ data: { id: key(), number: 99971, name: "Empty Bag", category: "Stock in Store", unit: "QTY", aliases: [] } });
    await run();
    expect(await db().item.findUnique({ where: { id: stray.id } })).toBeNull();
    expect(await db().auditEntry.count({ where: { recordId: stray.id, action: "delete_item" } })).toBe(1);
    await run();
    expect(await db().auditEntry.count({ where: { recordId: stray.id, action: "delete_item" } })).toBe(1);
    // Used on a slip → kept (history is never deleted).
    const used = await db().item.create({ data: { id: key(), number: 99972, name: " empty bag ", category: "Stock in Store", unit: "QTY", aliases: [] } });
    const farmId = await testFarm();
    await saveIGP({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), source: { kind: "supplier", ms: "M/s Test" }, lines: [{ itemId: used.id, qtyChallan: 2, qtyReceived: 2 }] });
    await run();
    expect(await db().item.findUnique({ where: { id: used.id } })).not.toBeNull();
    // Out of the way of the merge test below (one item per name).
    await db().item.update({ where: { id: used.id }, data: { name: `Used bag ${key()}` } });
    // Empty Bags itself (No. 1034) is still there and protected.
    expect((await db().item.findUnique({ where: { id: BAGS } }))?.number).toBe(1034);
  });

  test("Empty Bag merge: its slips and stock move onto Empty Bags No. 1034, then it is gone; re-runs as nothing", async () => {
    const fs = await import("node:fs");
    // Live: "Empty Bag" No. 1971 → "Empty Bags" No. 1034. Here 1971 is Eggs, so a stand-in No. is used for the stray.
    const sql = fs
      .readFileSync("prisma/migrations/20261210000001_merge_empty_bag/migration.sql", "utf8")
      .replace('l."number" = 1971', 'l."number" = 99973');
    const run = async () => {
      const body = sql.slice(sql.indexOf("BEGIN;") + "BEGIN;".length, sql.indexOf("COMMIT;"));
      // Statements are separated by a blank line (the DO block has ";" inside it).
      const stmts = body.replace(/^--.*$/gm, "").split(/;[ \t]*\n\s*\n/).map((x) => x.trim()).filter(Boolean);
      await db().$transaction(async (tx) => {
        for (const stmt of stmts) await tx.$executeRawUnsafe(stmt);
      });
    };
    const stray = await db().item.create({ data: { id: key(), number: 99973, name: "Empty Bag", category: "Stock in Store", unit: "BG", aliases: ["khali bori"] } });
    const farmId = await testFarm({ [BAGS]: 10 });
    const igp = await saveIGP({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), source: { kind: "supplier", ms: "M/s Test" }, lines: [{ itemId: stray.id, qtyChallan: 20, qtyReceived: 20 }] });
    expect(await stock(farmId, stray.id)).toBe(20);
    await run();
    expect(await db().item.findUnique({ where: { id: stray.id } })).toBeNull();
    expect(await stock(farmId, BAGS)).toBe(30);
    expect((await getSlipById(igp.id)).lines[0].itemId).toBe(BAGS);
    // Live made it in BG; 1 BG = 1 bag, so the 20 carry over as 20 Nos and Empty Bags stays QTY.
    expect((await db().item.findUnique({ where: { id: BAGS } }))?.unit).toBe("QTY");
    expect((await db().item.findUnique({ where: { id: BAGS } }))?.aliases).toEqual(expect.arrayContaining(["khali bori", "empty bag"]));
    const audits = () => db().auditEntry.count({ where: { recordId: BAGS, reason: { contains: "10 Dec 2026" } } });
    expect(await audits()).toBe(1);
    await run();
    expect(await audits()).toBe(1);
    expect(await stock(farmId, BAGS)).toBe(30);
  });
});

// ── SIS "+ Add" lines (per-line toggle, 15 Dec 2026) ──
test("SIS + Add: the line puts stock in (no stock needed), issue lines still take it out", async () => {
  const farmId = await testFarm({ diesel: 100, gloves: 1 });
  const sis = await saveSIS({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(),
    lines: [
      { itemId: "diesel", qty: 30, purpose: "Generator" },
      { itemId: "gloves", qty: 5, addToStock: true, purpose: "Found in store" },
      { itemId: "chips", qty: 2, addToStock: true },
    ],
  });
  expect(await stock(farmId, "diesel")).toBe(70);
  expect(await stock(farmId, "gloves")).toBe(6);
  expect(await stock(farmId, "chips")).toBe(2); // none before: an added line needs no stock
  const saved = await getSlipById(sis.id);
  expect(saved.lines[0]).toEqual({ itemId: "diesel", qty: 30, purpose: "Generator" });
  expect(saved.lines[1]).toEqual({ itemId: "gloves", qty: 5, addToStock: true, purpose: "Found in store" });

  // false = the default (issue): still checked against stock.
  const over = await errorOf(() =>
    saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "gloves", qty: 7, addToStock: false }] }),
  );
  expect(over).toEqual({ id: "err.onlyInStock", values: { n: "6" } });
});

test("SIS + Add: can't be returned; correction and cancel move stock the right way", async () => {
  const farmId = await testFarm({ diesel: 100 });
  const sis = await saveSIS({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(),
    lines: [{ itemId: "diesel", qty: 10 }, { itemId: "gloves", qty: 4, addToStock: true }],
  });
  expect(await errorOf(() => giveBack(sis.id, [{ lineIndex: 1, qty: 1 }]))).toEqual({ id: "err.onlyReturnable", values: { n: "0" } });

  const c1 = await correctSlip({ slipId: sis.id, lines: [{ index: 1, qty: 6 }], reason: "x", by: "Admin" });
  expect(c1.lines[1]).toMatchObject({ qty: 6, addToStock: true });
  expect(await stock(farmId, "gloves")).toBe(6);

  // Cancelling takes the added gloves back out — refused once they're used.
  await saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "gloves", qty: 5 }] });
  expect((await errorOf(() => cancelSlip({ slipId: c1.id, reason: "x", by: "Admin" })))?.id).toBe("err.wouldGoNegative");
});

test("Admin can edit the same slip again and again: same No. every time, stock follows each edit", async () => {
  const farmId = await testFarm({ diesel: 100 });
  const igp = await saveIGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(), truckNo: "LEA-1",
    source: { kind: "supplier", ms: "Shell" }, lines: [{ itemId: "gloves", qtyChallan: 10, qtyReceived: 10 }],
  });
  await correctSlip({ slipId: igp.id, lines: [{ index: 0, qty: 8 }], reason: "x", by: "Admin" });
  await correctSlip({ slipId: igp.id, lines: [{ index: 0, qty: 8 }], header: { truckNo: "LEA-2" }, reason: "y", by: "Admin" });
  const e3 = await correctSlip({ slipId: igp.id, lines: [{ index: 0, qty: 12 }], add: [{ itemId: "brush", qty: 2 }], reason: "z", by: "Admin" });
  expect(e3).toMatchObject({ id: igp.id, no: igp.no, truckNo: "LEA-2", status: "saved" });
  expect(await getSlipById(igp.id)).toMatchObject({ truckNo: "LEA-2", lines: [{ itemId: "gloves", qtyReceived: 12 }, { itemId: "brush", qtyReceived: 2 }] });
  expect(await stock(farmId, "gloves")).toBe(12);
  expect(await stock(farmId, "brush")).toBe(2);
  expect(await db().slip.count({ where: { no: { startsWith: `${igp.no}-C` } } })).toBe(0);
  expect((await db().auditEntry.findMany({ where: { recordId: igp.id, action: "correct" } })).map((a) => a.reason)).toEqual(["x", "y", "z"]);

  const sis = await saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "diesel", qty: 10 }] });
  for (const qty of [9, 8, 7, 6]) await correctSlip({ slipId: sis.id, lines: [{ index: 0, qty }], reason: "x", by: "Admin" });
  expect((await getSlipById(sis.id)).lines[0]).toMatchObject({ qty: 6 });
  expect(await stock(farmId, "diesel")).toBe(94);
  // A cancelled slip can't be edited.
  await cancelSlip({ slipId: sis.id, reason: "x", by: "Admin" });
  expect(await stock(farmId, "diesel")).toBe(100);
  expect((await errorOf(() => correctSlip({ slipId: sis.id, lines: [{ index: 0, qty: 5 }], reason: "x", by: "Admin" })))?.id).toBe("err.alreadyClosed");
});

test("T16 Class: optional on every slip type, kept, filtered, on the stock card and in reports; wrong value refused", async () => {
  const farmId = await testFarm({ diesel: 100, gloves: 50 });
  const to = await testFarm();
  const igp = await saveIGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(), source: { kind: "supplier", ms: "X" },
    lines: [{ itemId: "drill", qtyChallan: 2, qtyReceived: 2, itemClass: "permanent" }, { itemId: "gloves", qtyChallan: 1, qtyReceived: 1 }],
  });
  expect((await getSlipById(igp.id)).lines.map((l) => l.itemClass)).toEqual(["permanent", undefined]);
  expect((await errorOf(() =>
    saveIGP({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), source: { kind: "supplier", ms: "X" }, lines: [{ itemId: "drill", qtyChallan: 1, qtyReceived: 1, itemClass: "old" }] }),
  ))?.id).toBe("err.required");

  // Item + class must match on the same line.
  expect(await listSlips({ farmId, itemClass: "permanent" })).toHaveLength(1);
  expect(await listSlips({ farmId, itemClass: "permanent", itemId: "gloves" })).toHaveLength(0);
  expect(await listSlips({ farmId, itemClass: "temporary" })).toHaveLength(0);

  // The same item on two lines with different classes: each movement keeps its own.
  const sis = await saveSIS({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(),
    lines: [{ itemId: "diesel", qty: 10, itemClass: "temporary" }, { itemId: "diesel", qty: 5, itemClass: "discarded" }, { itemId: "gloves", qty: 3 }],
  });
  await returnUnused({ sisId: sis.id, date: today(), by: "Test", idempotencyKey: key(), lines: [{ lineIndex: 0, qty: 4 }] });
  expect((await getStockCard(farmId, "diesel")).map((m) => [m.qtyOut || -m.qtyIn, m.itemClass])).toEqual([[-100, undefined], [10, "temporary"], [5, "discarded"], [-4, "temporary"]]);

  const used = async (itemClass?: "temporary" | "discarded") =>
    (await getReport("consumption", { farmId, itemClass })).rows.map((r) => [r.item, r.class, r.used]);
  expect(await used()).toEqual([["diesel", "temporary", 6], ["diesel", "discarded", 5], ["gloves", null, 3]]);
  expect(await used("discarded")).toEqual([["diesel", "discarded", 5]]);
  expect((await getReport("item-stock-card", { farmId, itemId: "diesel", itemClass: "discarded" })).rows).toHaveLength(1);

  // Transfer: the receiver's gate pass has its own class per line.
  const ogp = await saveOGP({
    ...base(), farmId, idempotencyKey: key(), paperNo: key(), to: { kind: "farm", farmId: to },
    lines: [{ itemId: "drill", qty: 1, itemClass: "permanent" }, { itemId: "gloves", qty: 9 }],
  });
  await receiveTransfer({ ...base(), farmId: to, idempotencyKey: key(), paperNo: key(), transferId: ogp.transferId, lines: [{ qtyReceived: 1, itemClass: "permanent" }, { qtyReceived: 9 }] });
  expect((await getReport("transfers", { farmId, itemClass: "permanent" })).rows).toMatchObject([{ class: "permanent", sent: 1, received: 1 }]);
  expect((await getReport("transfers", { farmId, itemClass: "discarded" })).rows).toHaveLength(0);
});

test("T16 Class: Admin edits only the class (stock unchanged, audit says so), clears it, adds a line with one; farm asks for one", async () => {
  const farmId = await testFarm({ diesel: 100 });
  const sis = await saveSIS({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), lines: [{ itemId: "diesel", qty: 10 }] });
  const edit = (more: object) => correctSlip({ slipId: sis.id, lines: [], reason: "class", by: "Admin", ...more });
  expect((await edit({ lines: [{ index: 0, qty: 10, itemClass: "permanent" }] })).lines[0].itemClass).toBe("permanent");
  expect(await stock(farmId, "diesel")).toBe(90);
  const entry = await db().auditEntry.findFirst({ where: { recordId: sis.id, action: "correct" } });
  expect([entry?.old, entry?.new]).toEqual(["10", "10 (Permanent)"]);
  expect((await edit({ lines: [{ index: 0, qty: 10, itemClass: null }] })).lines[0].itemClass).toBeUndefined();
  expect((await errorOf(() => edit({ lines: [{ index: 0, qty: 10, itemClass: "old" }] })))?.id).toBe("err.required");

  const igp = await saveIGP({ ...base(), farmId, idempotencyKey: key(), paperNo: key(), source: { kind: "supplier", ms: "X" }, lines: [{ itemId: "diesel", qtyChallan: 1, qtyReceived: 1 }] });
  const request = await requestCorrection({ slipId: igp.id, itemId: "gloves", requestedQty: 2, itemClass: "temporary", reason: "missed", requestedBy: "Test" });
  expect(request.itemClass).toBe("temporary");
  const edited = await correctSlip({ slipId: igp.id, lines: [], add: [{ itemId: "gloves", qty: 2, itemClass: "temporary" }], reason: "missed", by: "Admin", requestId: request.id });
  expect(edited.lines.map((l) => l.itemClass)).toEqual([undefined, "temporary"]);
});
