// Admin edits and cancellations, farm correction requests.
// An edit changes the slip itself (same No., no new version — T13, 15 Dec 2026): its lines and its stock movements are
// rewritten to the new values, and the audit log keeps every edit's before / after and reason.
// Slips corrected before T13 stay as they were ("-C1" versions pointing at the original); their latest version is edited the same way.

import { DR_COUNTS, drCountsSchema } from "@/features/daily-report/schema";
import { ApiError } from "@/lib/api/errors";
import type { CorrectionInput, CorrectionLine, CorrectionRequestInput, SlipHeaderEdit } from "@/lib/api/types";
import { nowStamp, today } from "@/lib/dates";
import { fmtQty } from "@/lib/format";
import { lineSummary, paperNoKey, returnedPerLine, round3, slipDeltas, transferIdOf } from "@/lib/slip-rules";
import { paperNoOf, REMARKS_MAX } from "@/lib/validation";
import { ITEM_CLASSES, type CorrectionRequest, type DrCounts, type ItemClass, type Slip } from "@/types/domain";
import { db, type Tx } from "../db";
import { toCorrection } from "../mappers";
import {
  addMovements,
  assertNotNegative,
  audit,
  chain,
  family,
  getSlip,
  getTransfer,
  inTx,
  updateSlip,
  parse,
  returnsOf,
  withFarmLock,
  type SaveOpts,
} from "../repo";
import { drLines } from "./slips";

/** The slip's farm and, for a transfer's gate pass, the farm at the other end. */
async function farmsOfSlip(slipId: string) {
  const slip = await db().slip.findUnique({ where: { id: slipId }, select: { farmId: true, transferId: true } });
  if (!slip) throw new ApiError("err.notFound");
  if (!slip.transferId) return [slip.farmId];
  const t = await db().transfer.findUnique({ where: { id: slip.transferId }, select: { fromFarmId: true, toFarmId: true } });
  return [slip.farmId, t?.fromFarmId, t?.toFarmId];
}

/** Stock change per item from `before` to `after` (lines may be added, or a Daily Report's lines change). */
function itemDiff(before: Slip, after: Slip) {
  const totals = new Map<string, number>();
  for (const { itemId, delta } of slipDeltas(after)) totals.set(itemId, round3((totals.get(itemId) ?? 0) + delta));
  for (const { itemId, delta } of slipDeltas(before)) totals.set(itemId, round3((totals.get(itemId) ?? 0) - delta));
  return [...totals].map(([itemId, delta]) => ({ itemId, delta }));
}

/** A missed item can go on the slip: it exists, is Active, isn't on the slip yet, and the slip can take new lines. */
async function checkAddable(tx: Tx, slip: Slip, itemId: string, qty: number, bags: number | undefined) {
  if (slip.type === "DR") throw new ApiError("err.drNoAdd");
  // A received transfer's IGP holds exactly what the OGP sent.
  if (slip.type === "IGP" && slip.transferId) throw new ApiError("err.addNotOnTransfer");
  const item = await tx.item.findUnique({ where: { id: itemId } });
  if (!item) throw new ApiError("err.notFound");
  if (!item.active) throw new ApiError("err.itemInactive", { item: item.name });
  if (slip.lines.some((l) => l.itemId === itemId)) throw new ApiError("err.itemOnSlip", { item: item.name });
  if (!(qty > 0)) throw new ApiError("err.qtyAboveZero");
  if (item.isFeed) {
    if (bags === undefined || bags < 1) throw new ApiError("err.bagsRequired");
    if (!Number.isInteger(bags)) throw new ApiError("err.bagsWhole");
  }
  return item;
}

/** Lines can come off the slip (T10): not a received transfer's IGP, not an SIS with returns, and one line must stay. */
async function checkRemovable(tx: Tx, slip: Slip, indices: number[]) {
  if (slip.type === "DR") throw new ApiError("err.drNoAdd");
  if (indices.some((i) => !slip.lines[i])) throw new ApiError("err.notFound");
  if (slip.type === "IGP" && slip.transferId) throw new ApiError("err.addNotOnTransfer");
  // SIS returns point at line numbers; taking a line out would move them.
  if (slip.type === "SIS" && (await returnsOf(tx, slip)).some((r) => r.status === "saved")) throw new ApiError("err.removeHasReturns");
  if (new Set(indices).size >= slip.lines.length) throw new ApiError("err.removeLastLine");
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TEXTS = {
  IGP: ["biltyNo", "truckNo", "driverName", "demandNo", "challanNo", "challanDate", "remarks"],
  OGP: ["driverName", "vehicleNo", "remarks"],
  SIS: [],
  DR: ["remarks"],
} as const satisfies Record<Slip["type"], readonly (keyof SlipHeaderEdit)[]>;

/** T11: the header fields the Admin changed, checked like a new slip's (No. not used, date not ahead, one DR a day…). */
async function applyHeader(tx: Tx, original: Slip, c: Slip, h: SlipHeaderEdit, at?: string) {
  const ids = () => family(tx, original).then((f) => f.map((s) => s.id));
  if (h.paperNo !== undefined) {
    const paperNo = paperNoOf(c.type, h.paperNo);
    if (!paperNo) throw new ApiError("err.enterPaperNo");
    if (paperNoKey(paperNo) !== paperNoKey(original.paperNo)) {
      const hit = await tx.slip.findFirst({
        where: { farmId: c.farmId, type: c.type, paperNoKey: paperNoKey(paperNo), id: { notIn: await ids() }, OR: [{ correctionOf: null }, { status: "saved" }] },
        select: { no: true },
      });
      if (hit) throw new ApiError("err.paperNoUsed", { no: paperNo });
    }
    c.paperNo = paperNo;
  }
  if (h.date !== undefined && h.date !== original.date) {
    if (!DAY.test(h.date)) throw new ApiError("err.required");
    if (h.date > (at?.slice(0, 10) ?? today())) throw new ApiError("err.dateFuture");
    if (c.type === "SIS" && (await returnsOf(tx, original)).some((r) => r.status === "saved" && r.date < h.date!)) {
      throw new ApiError("err.returnBeforeIssue");
    }
    if (c.type === "DR") {
      const other = await tx.slip.findFirst({
        where: { farmId: c.farmId, type: "DR", date: h.date, status: "saved", id: { notIn: await ids() } },
        select: { no: true, paperNo: true },
      });
      if (other) throw new ApiError("err.drDateUsed", { date: h.date, no: other.paperNo || other.no });
    }
    c.date = h.date;
  }
  if (h.time !== undefined) {
    if (!/^\d{2}:\d{2}$/.test(h.time)) throw new ApiError("err.required");
    c.time = h.time;
  }
  const rec = c as unknown as Record<string, unknown>;
  for (const key of TEXTS[c.type] as readonly (keyof SlipHeaderEdit)[]) {
    const v = h[key];
    if (v === undefined) continue;
    const text = String(v).trim();
    if (key === "remarks" && text.length > REMARKS_MAX) throw new ApiError("err.remarksTooLong");
    if (key === "challanDate" && text && !DAY.test(text)) throw new ApiError("err.required");
    if (text) rec[key] = text;
    else delete rec[key];
  }
  if (c.type === "IGP" && (h.sourceKind !== undefined || h.ms !== undefined)) {
    if (c.transferId || c.source.kind === "farm") throw new ApiError("err.addNotOnTransfer");
    const kind = h.sourceKind ?? c.source.kind;
    if (kind !== "supplier" && kind !== "other") throw new ApiError("err.required");
    const ms = (h.ms ?? c.source.ms ?? "").trim();
    if (!ms) throw new ApiError("err.enterMs");
    c.source = { kind, ms };
  }
  if (c.type === "OGP" && (h.reason !== undefined || h.ms !== undefined)) {
    if (c.to.kind !== "outside") throw new ApiError("err.addNotOnTransfer");
    const reason = h.reason ?? c.to.reason;
    if (reason !== "repair" && reason !== "return" && reason !== "other") throw new ApiError("err.pickReason");
    const ms = (h.ms ?? c.to.ms ?? "").trim();
    if (!ms) throw new ApiError("err.enterMs");
    c.to = { kind: "outside", ms, reason };
  }
}

/** T16: Permanent / Discarded / Temporary, or nothing. Input comes straight from the request body. */
function checkClass(v: unknown): ItemClass | undefined {
  if (v === undefined || v === null) return undefined;
  if (!ITEM_CLASSES.includes(v as ItemClass)) throw new ApiError("err.required");
  return v as ItemClass;
}

/** T11: a line's other fields — Class (T16), Qty As Per Challan, Weight (IGP / OGP), Ledger Folio and Purpose (SIS). */
function applyLineFields(c: Slip, line: Slip["lines"][number], e: CorrectionLine) {
  const l = line as Record<string, unknown>;
  if (e.itemClass !== undefined) {
    const itemClass = checkClass(e.itemClass);
    if (itemClass) l.itemClass = itemClass;
    else delete l.itemClass;
  }
  if (e.qtyChallan !== undefined && "qtyChallan" in line) {
    if (transferIdOf(c)) throw new ApiError("err.addNotOnTransfer");
    if (!(e.qtyChallan > 0)) throw new ApiError("err.qtyAboveZero");
    l.qtyChallan = e.qtyChallan;
  }
  if (e.weightKg !== undefined && (c.type === "IGP" || c.type === "OGP")) {
    if (e.weightKg !== null && !(e.weightKg >= 0)) throw new ApiError("err.required");
    if (e.weightKg === null) delete l.weightKg;
    else l.weightKg = e.weightKg;
  }
  if (c.type === "SIS") {
    for (const k of ["ledgerFolio", "purpose"] as const) {
      const v = e[k]?.trim();
      if (v === undefined) continue;
      if (v) l[k] = v;
      else delete l[k];
    }
  }
}

const HEADER_KEYS = ["paperNo", "date", "time", "biltyNo", "truckNo", "driverName", "demandNo", "challanNo", "challanDate", "vehicleNo", "remarks"];

/** The audit's before / after: quantities, plus any header field that changed. */
function summary(s: Slip, other: Slip) {
  const a = s as unknown as Record<string, unknown>;
  const b = other as unknown as Record<string, unknown>;
  const fields = HEADER_KEYS.filter((k) => (a[k] ?? "") !== (b[k] ?? "")).map((k) => `${k}: ${a[k] ?? "—"}`);
  const party = (x: Slip) => (x.type === "IGP" ? `${x.source.kind} ${x.source.ms ?? ""}` : x.type === "OGP" ? `${x.to.ms ?? ""} ${x.to.reason ?? ""}` : "");
  if (party(s) !== party(other)) fields.push(`M/s: ${party(s).trim()}`);
  return [lineSummary(s), ...fields].join("; ");
}

/** Same slip apart from its number / status? Then the correction changes nothing. */
function sameContent(a: Slip, b: Slip) {
  const skip = new Set(["id", "no", "postedAt", "status", "correctionOf", "correctedBy"]);
  const strip = (s: Slip) => JSON.stringify(s, (k, v) => (skip.has(k) ? undefined : v));
  return strip(a) === strip(b);
}

/**
 * Admin edit (T13: in place, same No., as many times as needed): the right quantities, missed items added as new lines (T09),
 * lines taken off (T10), a Daily Report's right counts (T09), or any header / line field (T11). The slip's stock movements
 * are rewritten at its (new) date; stock never goes below zero. Returns the edited slip.
 */
export async function correctSlip(input: CorrectionInput, opts: SaveOpts = {}): Promise<Slip> {
  return withFarmLock(await farmsOfSlip(input.slipId), async (tx) => {
    const original = await getSlip(tx, input.slipId);
    if (original.status !== "saved") throw new ApiError("err.alreadyClosed");
    if (!input.reason.trim()) throw new ApiError("err.enterReason");
    if (original.type === "OGP" && original.transferId) {
      const transfer = await getTransfer(tx, original.transferId);
      if (transfer && transfer.status !== "in_transit") throw new ApiError("err.cannotCancelReceived");
    }

    const corrected = structuredClone(original) as Slip;
    if (corrected.type === "DR") {
      // Daily Report: the counts change; its Eggs / Hatching Eggs lines are worked out again, as on save.
      if (input.counts) {
        const counts = parse(drCountsSchema, input.counts);
        if (DR_COUNTS.some((k) => counts[k] !== corrected[k])) {
          Object.assign(corrected, counts);
          corrected.lines = await drLines(tx, counts);
        }
      }
    } else {
      const feed = await tx.item.findMany({ where: { id: { in: corrected.lines.map((l) => l.itemId) }, isFeed: true }, select: { id: true } });
      const feedIds = new Set(feed.map((i) => i.id));
      for (const entry of input.lines) {
        const { index, qty, bags } = entry;
        const line = corrected.lines[index];
        if (!line || qty < 0 || (corrected.type !== "IGP" && qty === 0)) throw new ApiError("err.qtyAboveZero");
        // Feed lines carry Bags next to the KG (client #26); a correction may fix them too.
        if (bags !== undefined && feedIds.has(line.itemId)) {
          if (!Number.isInteger(bags)) throw new ApiError("err.bagsWhole");
          if (bags < 1 && qty > 0) throw new ApiError("err.bagsRequired");
          line.bags = bags > 0 ? bags : undefined;
        }
        applyLineFields(corrected, line, entry);
        if ("qtyReceived" in line) {
          if (qty > line.qtyChallan && transferIdOf(corrected)) {
            throw new ApiError("err.cannotReceiveMore", { n: fmtQty(line.qtyChallan) });
          }
          line.qtyReceived = qty;
        } else {
          line.qty = qty;
        }
      }
      if (corrected.type === "SIS") {
        const returned = returnedPerLine(original, await returnsOf(tx, original));
        for (const { index } of input.lines) {
          const back = returned[index] ?? 0;
          if (back > 0 && corrected.lines[index].qty < back) throw new ApiError("err.belowReturned", { n: fmtQty(back) });
        }
      }
      // T10: lines taken off (a wrong item, or one entered twice).
      const remove = [...new Set(input.remove ?? [])];
      if (remove.length) {
        await checkRemovable(tx, corrected, remove);
        corrected.lines = corrected.lines.filter((_, i) => !remove.includes(i)) as typeof corrected.lines;
      }
      // T09: missed items, as new lines at the end (existing line numbers, and SIS returns that point at them, stay).
      for (const add of input.add ?? []) {
        const item = await checkAddable(tx, corrected, add.itemId, add.qty, add.bags);
        const bags = item.isFeed ? add.bags : undefined;
        const itemClass = checkClass(add.itemClass);
        if (corrected.type === "IGP") corrected.lines.push({ itemId: item.id, qtyChallan: add.qty, qtyReceived: add.qty, bags, itemClass });
        else corrected.lines.push({ itemId: item.id, qty: add.qty, bags, itemClass });
      }
    }
    if (input.header) await applyHeader(tx, original, corrected, input.header, opts.at);
    if (sameContent(original, corrected)) throw new ApiError("detail.noChange");

    await assertNotNegative(tx, original.farmId, itemDiff(original, corrected));

    // The slip keeps its id, No., posted-on stamp and status; only what the Admin changed is different.
    // Its stock movements (and an older "-C1" version's, if any) are replaced by the edited slip's, at its (new) date,
    // so the stock card shows one row per line with the right quantity.
    const versions = (await chain(tx, original)).map((s) => s.id);
    await tx.movement.deleteMany({ where: { farmId: original.farmId, slipId: { in: versions } } });
    await updateSlip(tx, corrected);
    await addMovements(tx, corrected, slipDeltas(corrected));

    const correctedTransferId = transferIdOf(corrected);
    if (correctedTransferId) {
      if (corrected.type === "OGP") await tx.transfer.update({ where: { id: correctedTransferId }, data: { ogpId: corrected.id } });
      if (corrected.type === "IGP") {
        await tx.transfer.update({
          where: { id: correctedTransferId },
          data: { igpId: corrected.id, status: corrected.lines.some((l) => l.qtyReceived < l.qtyChallan) ? "short" : "received" },
        });
      }
    }
    if (input.requestId) {
      await tx.correctionRequest.updateMany({
        where: { id: input.requestId },
        data: { status: "approved", correctionId: corrected.id },
      });
    }
    await audit(
      tx,
      {
        user: input.by,
        farmId: original.farmId,
        action: "correct",
        recordId: original.id,
        recordNo: original.no,
        old: summary(original, corrected),
        new: summary(corrected, original),
        reason: input.reason,
      },
      opts.at,
    );
    return corrected;
  });
}

/** Cancel reverses the slip's whole effect on stock. A received transfer's OGP can't be cancelled. */
export async function cancelSlip(input: { slipId: string; reason: string; by: string }, opts: SaveOpts = {}): Promise<Slip> {
  return withFarmLock(await farmsOfSlip(input.slipId), async (tx) => {
    const slip = await getSlip(tx, input.slipId);
    if (slip.status !== "saved") throw new ApiError("err.alreadyClosed");
    if (!input.reason.trim()) throw new ApiError("err.enterReason");

    const transferId = transferIdOf(slip);
    const transfer = transferId ? await getTransfer(tx, transferId) : undefined;
    if (slip.type === "OGP" && transfer && transfer.status !== "in_transit") throw new ApiError("err.cannotCancelReceived");

    // An SIS's returns are part of its effect: only what was really used (issued − returned) goes back.
    const returns = await returnsOf(tx, slip);
    const ids = [...(await chain(tx, slip)).map((s) => s.id), ...returns.map((r) => r.id)];
    const sums = await tx.movement.groupBy({
      by: ["itemId"],
      where: { farmId: slip.farmId, slipId: { in: ids } },
      _sum: { qtyIn: true, qtyOut: true },
    });
    const reversal = sums.map((r) => ({ itemId: r.itemId, delta: -round3((r._sum.qtyIn ?? 0) - (r._sum.qtyOut ?? 0)) }));
    await assertNotNegative(tx, slip.farmId, reversal);
    await addMovements(tx, slip, reversal);
    await tx.slip.update({ where: { id: slip.id }, data: { status: "cancelled" } });
    slip.status = "cancelled";
    const stamp = opts.at ?? nowStamp();
    await tx.sisReturn.updateMany({
      where: { id: { in: returns.filter((x) => x.status === "saved").map((r) => r.id) } },
      data: { status: "cancelled", cancelledBy: input.by, cancelledAt: stamp, cancelReason: input.reason.trim() },
    });

    if (transfer && slip.type === "OGP") await tx.transfer.update({ where: { id: transfer.id }, data: { status: "cancelled" } });
    if (transfer && slip.type === "IGP") {
      await tx.transfer.update({ where: { id: transfer.id }, data: { status: "in_transit", igpId: null, receivedAt: null } });
    }
    await audit(
      tx,
      { user: input.by, farmId: slip.farmId, action: "cancel", recordId: slip.id, recordNo: slip.no, reason: input.reason },
      opts.at,
    );
    return slip;
  });
}

/** Farm asks the Admin: a line's right quantity, a missed item (T09), a line off (T10), or a Daily Report's right counts (T09). */
export function requestCorrection(input: CorrectionRequestInput, opts: SaveOpts = {}): Promise<CorrectionRequest> {
  return inTx(async (tx) => {
    const slip = await getSlip(tx, input.slipId);
    if (slip.status !== "saved") throw new ApiError("err.alreadyClosed");
    if (!input.reason.trim()) throw new ApiError("err.enterReason");
    let data: { kind: "qty" | "add" | "remove" | "dr"; lineIndex?: number; requestedQty?: number; itemId?: string; bags?: number; itemClass?: ItemClass; drCounts?: DrCounts };
    if (slip.type === "DR") {
      if (!input.counts) throw new ApiError("err.required");
      const counts = parse(drCountsSchema, input.counts);
      if (DR_COUNTS.every((k) => counts[k] === slip[k])) throw new ApiError("detail.noChange");
      data = { kind: "dr", drCounts: counts };
    } else if (input.itemId) {
      const qty = input.requestedQty ?? NaN;
      const item = await checkAddable(tx, slip, input.itemId, qty, input.bags);
      data = { kind: "add", itemId: item.id, requestedQty: qty, bags: item.isFeed ? input.bags : undefined, itemClass: checkClass(input.itemClass) };
    } else if (input.remove) {
      if (input.lineIndex === undefined) throw new ApiError("err.notFound");
      await checkRemovable(tx, slip, [input.lineIndex]);
      data = { kind: "remove", lineIndex: input.lineIndex };
    } else {
      if (input.lineIndex === undefined || !slip.lines[input.lineIndex]) throw new ApiError("err.notFound");
      if (!((input.requestedQty ?? NaN) >= 0)) throw new ApiError("err.required");
      data = { kind: "qty", lineIndex: input.lineIndex, requestedQty: input.requestedQty };
    }
    const row = await tx.correctionRequest.create({
      data: {
        id: `cr-${crypto.randomUUID()}`,
        slipId: slip.id,
        farmId: slip.farmId,
        ...data,
        reason: input.reason.trim(),
        requestedBy: input.requestedBy,
        at: opts.at ?? nowStamp(),
        status: "open",
      },
    });
    await audit(
      tx,
      { user: input.requestedBy, farmId: slip.farmId, action: "request_correction", recordId: slip.id, recordNo: slip.no, reason: row.reason },
      opts.at,
    );
    return toCorrection(row);
  });
}

export function rejectCorrection(input: { requestId: string; note: string; by: string }): Promise<CorrectionRequest> {
  return inTx(async (tx) => {
    const request = await tx.correctionRequest.findUnique({ where: { id: input.requestId } });
    if (!request || request.status !== "open") throw new ApiError("err.notFound");
    if (!input.note.trim()) throw new ApiError("err.enterReason");
    const row = await tx.correctionRequest.update({
      where: { id: request.id },
      data: { status: "rejected", note: input.note.trim() },
    });
    const slip = await getSlip(tx, request.slipId);
    await audit(tx, { user: input.by, farmId: slip.farmId, action: "reject_correction", recordId: slip.id, recordNo: slip.no, reason: row.note ?? "" });
    return toCorrection(row);
  });
}

export async function listCorrectionRequests(f: { farmId?: string; status?: "open" | "approved" | "rejected" } = {}) {
  const rows = await db().correctionRequest.findMany({
    where: { ...(f.farmId ? { farmId: f.farmId } : {}), ...(f.status ? { status: f.status } : {}) },
    orderBy: { at: "desc" },
  });
  return rows.map(toCorrection);
}
