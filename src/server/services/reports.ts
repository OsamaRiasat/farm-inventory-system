// A7 — the eight reports from the requirements. Quantities come from movements, so corrections and
// cancellations are always included. The data is loaded once per report into a snapshot; the logic is plain code.

import { daysBetween, today } from "@/lib/dates";
import { eggsToStock } from "@/features/daily-report/schema";
import { slipClasses } from "@/lib/slips";
import { allBalances, farmBalances, movementClasses, stockCard } from "@/lib/stock";
import type { ReportFilters, ReportResult, ReportRow, ReportType } from "@/lib/api/types";
import type { AuditEntry, DR, Farm, Item, ItemClass, Movement, OGP, SISReturn, Slip, Transfer } from "@/types/domain";
import { db } from "../db";
import { farmInclude, returnInclude, slipInclude, toAudit, toFarm, toItem, toMovement, toReturn, toSlip, toTransfer } from "../mappers";

export type Snapshot = {
  farms: Farm[];
  items: Item[];
  slips: Slip[];
  transfers: Transfer[];
  movements: Movement[];
  returns: SISReturn[];
  audit: AuditEntry[];
};

/** Everything a report may need. Fine for 11 farms; narrow by date / farm here if reports get slow. */
async function loadSnapshot(): Promise<Snapshot> {
  const [farms, items, slips, transfers, movements, returns, audit] = await Promise.all([
    db().farm.findMany({ include: farmInclude, orderBy: { seq: "asc" } }),
    db().item.findMany({ orderBy: { number: "asc" } }),
    db().slip.findMany({ include: slipInclude }),
    db().transfer.findMany(),
    db().movement.findMany({ orderBy: { id: "asc" } }),
    db().sisReturn.findMany({ include: returnInclude }),
    db().auditEntry.findMany({ orderBy: { id: "asc" } }),
  ]);
  return {
    farms: farms.map(toFarm),
    items: items.map(toItem),
    slips: slips.map(toSlip),
    transfers: transfers.map(toTransfer),
    movements: movements.map(toMovement),
    returns: returns.map(toReturn),
    audit: audit.map(toAudit),
  };
}

export async function getReport(type: ReportType, filters: ReportFilters = {}): Promise<ReportResult> {
  return buildReport(await loadSnapshot(), type, filters);
}

export function buildReport(s: Snapshot, type: ReportType, f: ReportFilters): ReportResult {
  const inRange = (date: string) => (!f.from || date >= f.from) && (!f.to || date <= f.to);
  const farmOk = (farmId?: string) => !f.farmId || farmId === f.farmId;
  const itemOk = (itemId: string) => {
    if (f.itemId && itemId !== f.itemId) return false;
    if (f.category) return s.items.find((i) => i.id === itemId)?.category === f.category;
    return true;
  };
  const classOk = (c?: ItemClass) => !f.itemClass || c === f.itemClass;
  const slipById = new Map(s.slips.map((x) => [x.id, x]));
  // "Return unused" movements belong to their SIS: they open it and count against its use.
  for (const r of s.returns) slipById.set(r.id, slipById.get(r.sisId)!);
  const byTime = (a: Slip, b: Slip) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`);
  // The version of each slip that counts: corrected originals are replaced by their correction.
  const effective = s.slips.filter((x) => x.status === "saved");

  switch (type) {
    case "stock-on-hand": {
      const items = s.items.filter((i) => i.active && itemOk(i.id));
      if (f.farmId) {
        const bal = farmBalances(s.movements, f.farmId);
        return {
          columns: [
            { key: "item", label: "line.item", kind: "item" },
            { key: "category", label: "stock.category", kind: "text" },
            { key: "qty", label: "card.balance", kind: "qty" },
            { key: "unit", label: "line.unit", kind: "unit" },
          ],
          rows: items.map((i) => ({ item: i.id, category: i.category, qty: bal.get(i.id) ?? 0, unit: i.unit })),
        };
      }
      const all = allBalances(s.movements);
      const transit = new Map<string, number>();
      for (const t of s.transfers.filter((x) => x.status === "in_transit")) {
        for (const l of (slipById.get(t.ogpId) as OGP).lines) transit.set(l.itemId, (transit.get(l.itemId) ?? 0) + l.qty);
      }
      return {
        columns: [
          { key: "item", label: "line.item", kind: "item" },
          { key: "category", label: "stock.category", kind: "text" },
          { key: "qty", label: "admin.allFarms", kind: "qty" },
          { key: "transit", label: "rep.inTransit", kind: "qty" },
          { key: "unit", label: "line.unit", kind: "unit" },
        ],
        rows: items.map((i) => ({
          item: i.id,
          category: i.category,
          qty: [...all.values()].reduce((n, farm) => n + (farm.get(i.id) ?? 0), 0),
          transit: transit.get(i.id) ?? 0,
          unit: i.unit,
        })),
      };
    }

    case "item-stock-card": {
      const columns: ReportResult["columns"] = [
        { key: "date", label: "slip.date", kind: "date" },
        { key: "ref", label: "col.no", kind: "slip" },
        { key: "class", label: "line.class", kind: "class" },
        { key: "in", label: "card.in", kind: "qty" },
        { key: "out", label: "card.out", kind: "qty" },
        { key: "balance", label: "card.balance", kind: "qty" },
      ];
      if (!f.farmId || !f.itemId) return { columns, rows: [], note: "rep.pickFarmItem" };
      const card = stockCard(s.movements, f.farmId, f.itemId);
      const returnById = new Map(s.returns.map((x) => [x.id, x]));
      const classes = movementClasses(card, (id) => {
        const slip = slipById.get(id);
        const ret = returnById.get(id);
        if (ret) return ret.lines.filter((l) => l.itemId === f.itemId).map((l) => slip?.lines[l.lineIndex]?.itemClass);
        return (slip?.lines ?? []).filter((l) => l.itemId === f.itemId && ("qtyReceived" in l ? l.qtyReceived : l.qty)).map((l) => l.itemClass);
      });
      return {
        columns,
        rows: card
          .filter((m) => inRange(m.date) && classOk(classes.get(m.id)))
          .map((m) => ({ date: m.date, class: classes.get(m.id) ?? null, ref: slipById.get(m.slipId)?.id ?? (m.slipId === "opening" ? null : m.slipId), in: m.qtyIn || null, out: m.qtyOut || null, balance: m.balance })),
      };
    }

    case "consumption": {
      // From the SIS lines, not the movements, because only a line knows its class (T16): issued − added − returned unused.
      // Cancelled slips (and their returns) are not "saved", so they don't count; an edited slip has its new lines.
      const used = new Map<string, { farm: string; item: string; class: ItemClass | null; n: number }>();
      const count = (farm: string, date: string, itemId: string, c: ItemClass | undefined, n: number) => {
        if (!inRange(date) || !farmOk(farm) || !itemOk(itemId) || !classOk(c)) return;
        const key = `${farm}|${itemId}|${c ?? ""}`;
        const row = used.get(key) ?? { farm, item: itemId, class: c ?? null, n: 0 };
        row.n += n;
        used.set(key, row);
      };
      for (const slip of effective) {
        if (slip.type !== "SIS") continue;
        for (const x of slip.shedRows) count(slip.farmId, slip.date, x.feedItemId, undefined, x.feedKg);
        for (const l of slip.lines) count(slip.farmId, slip.date, l.itemId, l.itemClass, l.addToStock ? -l.qty : l.qty);
      }
      for (const ret of s.returns) {
        if (ret.status !== "saved") continue;
        // A return may point at an older version of its SIS; the latest one has the right class.
        let sis = slipById.get(ret.sisId);
        while (sis?.correctedBy) sis = slipById.get(sis.correctedBy);
        for (const l of ret.lines) count(ret.farmId, ret.date, l.itemId, sis?.lines[l.lineIndex]?.itemClass, -l.qty);
      }
      return {
        columns: [
          { key: "farm", label: "col.farm", kind: "farm" },
          { key: "item", label: "line.item", kind: "item" },
          { key: "class", label: "line.class", kind: "class" },
          { key: "used", label: "rep.used", kind: "qty" },
          { key: "unit", label: "line.unit", kind: "unit" },
        ],
        rows: [...used.values()]
          .map((x) => ({ farm: x.farm, item: x.item, class: x.class, used: Math.round(x.n * 1000) / 1000, unit: s.items.find((i) => i.id === x.item)?.unit ?? "" }))
          .filter((x) => x.used !== 0)
          .sort((a, b) => a.farm.localeCompare(b.farm) || b.used - a.used),
      };
    }

    case "feed-mortality": {
      const rows: ReportRow[] = [];
      const daily = new Map<string, Map<string, number>>();
      for (const slip of effective.filter((x) => x.type === "SIS" && inRange(x.date) && farmOk(x.farmId)).sort(byTime)) {
        if (slip.type !== "SIS") continue;
        const farm = s.farms.find((x) => x.id === slip.farmId);
        for (const r of slip.shedRows) {
          const shed = farm?.sheds.find((x) => x.id === r.shedId)?.name ?? r.shedId;
          rows.push({ date: slip.date, farm: slip.farmId, shed, feed: r.feedKg, male: r.mortMale, female: r.mortFemale });
          const series = daily.get(shed) ?? new Map<string, number>();
          series.set(slip.date, (series.get(slip.date) ?? 0) + r.mortMale + r.mortFemale);
          daily.set(shed, series);
        }
      }
      const sum = (k: string) => rows.reduce((n, r) => n + Number(r[k] ?? 0), 0);
      return {
        columns: [
          { key: "date", label: "slip.date", kind: "date" },
          { key: "farm", label: "col.farm", kind: "farm" },
          { key: "shed", label: "sis.shed", kind: "text" },
          { key: "feed", label: "sis.feedUsed", kind: "qty" },
          { key: "male", label: "sis.mortMale", kind: "qty" },
          { key: "female", label: "sis.mortFemale", kind: "qty" },
        ],
        rows,
        totals: { feed: sum("feed"), male: sum("male"), female: sum("female") },
        // One farm: a line per shed. All farms would be too many lines to read.
        series: f.farmId
          ? [...daily].map(([name, points]) => ({ name, points: [...points].map(([date, value]) => ({ date, value })) }))
          : undefined,
      };
    }

    case "gate-register":
      return {
        columns: [
          { key: "date", label: "slip.date", kind: "date" },
          { key: "time", label: "slip.time", kind: "text" },
          { key: "no", label: "col.no", kind: "slip" },
          { key: "type", label: "col.type", kind: "type" },
          { key: "farm", label: "col.farm", kind: "farm" },
          { key: "party", label: "rep.fromTo", kind: "text" },
          { key: "lines", label: "rep.lines", kind: "qty" },
          { key: "class", label: "line.class", kind: "class" },
          { key: "status", label: "col.status", kind: "status" },
        ],
        rows: s.slips
          .filter((x) => (x.type === "IGP" || x.type === "OGP") && !x.correctionOf && (!f.type || x.type === f.type) && inRange(x.date) && farmOk(x.farmId))
          .filter((x) => (!f.itemId && !f.itemClass) || x.lines.some((l) => (!f.itemId || l.itemId === f.itemId) && classOk(l.itemClass)))
          .sort(byTime)
          .map((x) => ({ date: x.date, time: x.time, no: x.id, type: x.type, farm: x.farmId, party: partyOf(s, x), lines: x.lines.length, class: slipClasses(x).join(",") || null, status: x.status })),
      };

    case "transfers":
      return {
        columns: [
          { key: "date", label: "slip.date", kind: "date" },
          { key: "ogp", label: "transfer.ogpNo", kind: "slip" },
          { key: "from", label: "transfer.fromFarm", kind: "farm" },
          { key: "to", label: "rep.toFarm", kind: "farm" },
          { key: "class", label: "line.class", kind: "class" },
          { key: "sent", label: "rep.sent", kind: "qty" },
          { key: "received", label: "rep.received", kind: "qty" },
          { key: "short", label: "rep.short", kind: "qty" },
          { key: "status", label: "col.status", kind: "status" },
        ],
        rows: s.transfers
          .filter((t) => (farmOk(t.fromFarmId) || farmOk(t.toFarmId)) && inRange(t.sentAt.slice(0, 10)))
          .filter((t) => !f.itemClass || (slipById.get(t.ogpId) as OGP).lines.some((l) => classOk(l.itemClass)))
          .map((t) => {
            const ogp = slipById.get(t.ogpId) as OGP;
            const igp = t.igpId ? slipById.get(t.igpId) : undefined;
            // With a class picked, only that class's lines count (the IGP has the OGP's lines, in the same order).
            const counts = (_: unknown, i: number) => classOk(ogp.lines[i]?.itemClass);
            const sent = ogp.lines.filter(counts).reduce((n, l) => n + l.qty, 0);
            const received = igp?.type === "IGP" ? igp.lines.filter(counts).reduce((n, l) => n + l.qtyReceived, 0) : null;
            return {
              date: t.sentAt.slice(0, 10),
              ogp: ogp.id,
              from: t.fromFarmId,
              to: t.toFarmId,
              class: slipClasses(ogp).join(",") || null,
              sent,
              received,
              short: received === null ? null : sent - received || null,
              status: t.status,
            };
          }),
      };

    case "out-for-repair":
      return {
        columns: [
          { key: "date", label: "slip.date", kind: "date" },
          { key: "no", label: "col.no", kind: "slip" },
          { key: "farm", label: "col.farm", kind: "farm" },
          { key: "ms", label: "rep.ms", kind: "text" },
          { key: "item", label: "line.item", kind: "item" },
          { key: "class", label: "line.class", kind: "class" },
          { key: "qty", label: "line.qty", kind: "qty" },
          { key: "days", label: "rep.daysOut", kind: "qty" },
        ],
        rows: effective
          .filter((x): x is OGP => x.type === "OGP" && x.to.kind === "outside" && x.to.reason === "repair" && farmOk(x.farmId) && inRange(x.date))
          .sort(byTime)
          .flatMap((x) =>
            x.lines
              .filter((l) => itemOk(l.itemId) && classOk(l.itemClass))
              .map((l) => ({ date: x.date, no: x.id, farm: x.farmId, ms: x.to.kind === "outside" ? (x.to.ms ?? "") : "", item: l.itemId, class: l.itemClass ?? null, qty: l.qty, days: daysBetween(x.date, today()) })),
          ),
      };

    case "corrections":
      return {
        columns: [
          { key: "at", label: "rep.when", kind: "stamp" },
          { key: "farm", label: "col.farm", kind: "farm" },
          { key: "action", label: "rep.what", kind: "action" },
          { key: "record", label: "col.no", kind: "slip" },
          { key: "change", label: "rep.change", kind: "text" },
          { key: "reason", label: "detail.reason", kind: "text" },
          { key: "by", label: "rep.by", kind: "text" },
        ],
        rows: s.audit
          .filter((a) => ["correct", "cancel", "cancel_return", "count", "resolve_shortfall"].includes(a.action) && farmOk(a.farmId) && inRange(a.at.slice(0, 10)))
          .sort((a, b) => b.at.localeCompare(a.at))
          .map((a) => ({
            at: a.at,
            farm: a.farmId ?? null,
            action: a.action,
            record: slipById.has(a.recordId) ? a.recordId : a.recordNo,
            change: a.old || a.new ? `${a.old ?? ""} → ${a.new ?? ""}` : "",
            reason: a.reason ?? "",
            by: a.user,
          })),
      };

    case "daily-reports": {
      // T07: every Daily Report that counts (cancelled and corrected-away ones left out), oldest first.
      const reports = effective.filter((x): x is DR => x.type === "DR" && farmOk(x.farmId) && inRange(x.date)).sort(byTime);
      const counts = ["eggsReceived", "hatchingEggs", "marketEggs", "discardedEggs", "toStock", "gattaTray", "plasticTray", "eggsBox", "emptyBags"] as const;
      const rows = reports.map((x) => ({
        date: x.date,
        farm: x.farmId,
        no: x.id,
        eggsReceived: x.eggsReceived,
        hatchingEggs: x.hatchingEggs,
        marketEggs: x.marketEggs,
        discardedEggs: x.discardedEggs,
        toStock: eggsToStock(x),
        gattaTray: x.gattaTray,
        plasticTray: x.plasticTray,
        eggsBox: x.eggsBox,
        emptyBags: x.emptyBags,
        remarks: x.remarks ?? "",
      }));
      const totals: ReportRow = {};
      for (const k of counts) totals[k] = rows.reduce((n, r) => n + r[k], 0);
      return {
        columns: [
          { key: "date", label: "slip.dateDR", kind: "date" },
          { key: "farm", label: "col.farm", kind: "farm" },
          { key: "no", label: "col.no", kind: "slip" },
          { key: "eggsReceived", label: "dr.eggsReceived", kind: "qty" },
          { key: "hatchingEggs", label: "dr.hatchingEggs", kind: "qty" },
          { key: "marketEggs", label: "dr.marketEggs", kind: "qty" },
          { key: "discardedEggs", label: "dr.discardedEggs", kind: "qty" },
          { key: "toStock", label: "dr.toStock", kind: "qty" },
          { key: "gattaTray", label: "dr.gattaTray", kind: "qty" },
          { key: "plasticTray", label: "dr.plasticTray", kind: "qty" },
          { key: "eggsBox", label: "dr.eggsBox", kind: "qty" },
          { key: "emptyBags", label: "dr.emptyBags", kind: "qty" },
          { key: "remarks", label: "slip.remarks", kind: "text" },
        ],
        rows,
        totals: rows.length ? totals : undefined,
      };
    }
  }
}

/** IGP: who it came from. OGP: where it went. */
export function partyOf(s: Snapshot, slip: Slip) {
  const farmName = (id?: string) => s.farms.find((f) => f.id === id)?.name ?? "";
  if (slip.type === "IGP") return slip.source.kind === "farm" ? farmName(slip.source.farmId) : (slip.source.ms ?? "");
  if (slip.type === "OGP") return slip.to.kind === "farm" ? farmName(slip.to.farmId) : (slip.to.ms ?? "");
  return "";
}
