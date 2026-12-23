import { z } from "zod";
import { fmtQty } from "@/lib/format";
import { type MsgId, type MsgValues } from "@/lib/i18n";
import en from "@/messages/en.json";
import { ITEM_CLASSES, type Item, type SlipType } from "@/types/domain";

// Shared slip rules. Every message is a message id, so the form and the mock API say the same words.

/** What the rules need to know about the farm: its items, stock, today, and paper numbers already used. */
export type RuleContext = {
  item: (id: string) => Item | undefined;
  stockOf: (itemId: string) => number;
  /** ISO date the save happens on. */
  today?: string;
  /** System number of this farm's slip that already has this paper number, if any. */
  paperNoUsed?: (type: SlipType, paperNo: string) => string | undefined;
};

export type FieldError = { path: (string | number)[]; id: MsgId; values?: MsgValues };

function isMsgId(s: string): s is MsgId {
  return s in en;
}

/** Zod issues → field errors. Zod's own type messages become "Required". */
export function toFieldErrors(error: z.ZodError): FieldError[] {
  return error.issues.map((issue) => ({
    path: issue.path.filter((p): p is string | number => typeof p !== "symbol"),
    id: isMsgId(issue.message) ? issue.message : "err.required",
    values: issue.code === "custom" ? (issue.params as MsgValues | undefined) : undefined,
  }));
}

export const text = z.string().trim();
export const optionalText = z.string().trim().optional();
/** IGP / OGP Remarks: optional, one note for the whole slip. */
export const REMARKS_MAX = 200;
export const remarks = z.string().trim().max(REMARKS_MAX, "err.remarksTooLong").optional();
export const required = z.string().trim().min(1, "err.required");

export const positiveQty = z.number({ error: "err.qtyAboveZero" }).positive("err.qtyAboveZero");
export const zeroOrMore = z.number({ error: "err.required" }).min(0, "err.required");

type Ctx = z.RefinementCtx;

/** Number of bags on a feed line (client #26): a whole number, at least 1. Stock stays in KG. */
export const bags = z.number({ error: "err.bagsRequired" }).int("err.bagsWhole").min(1, "err.bagsRequired").optional();

/** Permanent / Discarded / Temporary on a line (T16): optional. */
export const itemClass = z.enum(ITEM_CLASSES).optional();

/** Feed items (`isFeed`) need the number of bags next to the KG. */
export function checkBags(rules: RuleContext, itemId: string, bags: number | undefined, path: (string | number)[], ctx: Ctx) {
  if (rules.item(itemId)?.isFeed && bags === undefined) {
    ctx.addIssue({ code: "custom", message: "err.bagsRequired", path: [...path, "bags"] });
  }
}

/** Bags are kept on feed lines only; anything typed on another item is dropped. */
export function feedBagsOnly<L extends { bags?: number }>(rules: RuleContext, itemId: string, line: L): L {
  if (line.bags === undefined || rules.item(itemId)?.isFeed) return line;
  const rest = { ...line };
  delete rest.bags;
  return rest;
}

/** The line must name a known item. Any quantity may have decimals (client #21: 0.5 ROLL, 0.5 Qty). */
export function checkItem(rules: RuleContext, itemId: string, path: (string | number)[], ctx: Ctx) {
  if (!rules.item(itemId)) {
    ctx.addIssue({ code: "custom", message: "err.pickItem", path: [...path, "itemId"] });
  }
}

/** Adds up quantities per item across lines; the line that goes over the farm's stock gets the error. */
export function checkStock(
  rules: RuleContext,
  uses: { itemId: string; qty: number; path: (string | number)[] }[],
  ctx: Ctx,
) {
  const totals = new Map<string, number>();
  for (const use of uses) {
    const total = (totals.get(use.itemId) ?? 0) + use.qty;
    totals.set(use.itemId, total);
    const stock = rules.stockOf(use.itemId);
    if (total > stock) {
      ctx.addIssue({ code: "custom", message: "err.onlyInStock", params: { n: fmtQty(stock) }, path: use.path });
    }
  }
}

export const slipBase = z.object({
  farmId: required,
  paperNo: z.string().trim().min(1, "err.enterPaperNo"),
  date: required,
  time: required,
  preparedBy: required,
  idempotencyKey: required,
});

/** Date: any past date (earlier months too), never in the future. Paper number: not used before on this farm's slips of this type. */
export function checkSlipBase(rules: RuleContext, type: SlipType, v: { date: string; paperNo: string }, ctx: Ctx) {
  if (rules.today) {
    if (v.date > rules.today) ctx.addIssue({ code: "custom", message: "err.dateFuture", path: ["date"] });
  }
  const usedBy = v.paperNo ? rules.paperNoUsed?.(type, v.paperNo) : undefined;
  if (usedBy) ctx.addIssue({ code: "custom", message: "err.paperNoUsed", params: { no: v.paperNo }, path: ["paperNo"] });
}

/** "0123", " igp-0123 " → "IGP-0123": the type prefix the paper slip prints, plus what the farm typed. */
export function paperNoOf(type: SlipType, typed: string | undefined) {
  const rest = (typed ?? "").trim().replace(new RegExp(`^${type}\\s*-?\\s*`, "i"), "").trim();
  return rest ? `${type}-${rest}` : "";
}

/** Compares paper numbers ignoring case and spaces. */
export function samePaperNo(a: string, b: string) {
  const norm = (s: string) => s.replace(/\s+/g, "").toUpperCase();
  return norm(a) === norm(b);
}
