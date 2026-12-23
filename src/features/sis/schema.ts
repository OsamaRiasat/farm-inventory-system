import { z } from "zod";
import { bags, checkBags, checkItem, checkSlipBase, checkStock, itemClass, optionalText, positiveQty, slipBase, type RuleContext } from "@/lib/validation";

const count = z.number({ error: "err.required" }).int("err.wholeNumber").min(0, "err.required");

/**
 * F5 New SIS. Items used go down. Feed is an item line like any other.
 * shedRows (feed & mortality per shed) are no longer entered; old slips and the API still accept them.
 */
export function sisSchema(rules: RuleContext) {
  return slipBase
    .extend({
      shedRows: z
        .array(
          z.object({
            shedId: z.string().min(1),
            feedItemId: z.string(),
            feedKg: z.number({ error: "err.required" }).min(0, "err.required"),
            mortMale: count,
            mortFemale: count,
          }),
        )
        .default([]),
      lines: z.array(
        z.object({
          itemId: z.string(),
          qty: positiveQty,
          bags,
          itemClass,
          ledgerFolio: optionalText,
          purpose: optionalText,
          shedId: z.string().optional(),
          /** "+ Add": this line puts the qty into stock instead of issuing it. Off by default. */
          addToStock: z.boolean().optional().transform((v) => (v ? (true as const) : undefined)),
        }),
      ),
    })
    .superRefine((v, ctx) => {
      checkSlipBase(rules, "SIS", v, ctx);
      if (v.shedRows.length === 0 && v.lines.length === 0) {
        ctx.addIssue({ code: "custom", message: "err.noLines", path: ["lines"] });
      }
      v.shedRows.forEach((r, i) => {
        if (r.feedKg > 0 && !rules.item(r.feedItemId)?.isFeed) {
          ctx.addIssue({ code: "custom", message: "err.pickItem", path: ["shedRows", i, "feedItemId"] });
        }
      });
      v.lines.forEach((l, i) => {
        checkItem(rules, l.itemId, ["lines", i], ctx);
        checkBags(rules, l.itemId, l.bags, ["lines", i], ctx);
      });
      checkStock(
        rules,
        [
          ...v.shedRows
            .map((r, i) => ({ itemId: r.feedItemId, qty: r.feedKg, path: ["shedRows", i, "feedKg"] }))
            .filter((use) => use.qty > 0),
          // Only issued lines need stock; "+ Add" lines put it in.
          ...v.lines.flatMap((l, i) => (l.addToStock ? [] : [{ itemId: l.itemId, qty: l.qty, path: ["lines", i, "qty"] }])),
        ],
        ctx,
      );
    });
}

export type SisInput = z.infer<ReturnType<typeof sisSchema>>;
