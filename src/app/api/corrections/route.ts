import type { DrCounts, ItemClass } from "@/types/domain";
import { farmFor, handler } from "@/server/route";
import { listCorrectionRequests, requestCorrection } from "@/server/services/corrections";
import { visibleSlip } from "@/server/visible";

export const GET = handler("user", ({ query, user }) => {
  const status = query.get("status");
  return listCorrectionRequests({
    farmId: farmFor(user, query.get("farmId")),
    status: status === "open" || status === "approved" || status === "rejected" ? status : undefined,
  });
});

/** Farm User: ask the Admin to correct a line, add a missed item, take a line off, or fix a Daily Report's counts on their farm's slip. */
export const POST = handler("user", async ({ body, user }) => {
  const b = await body();
  const slip = await visibleSlip(user, String(b.slipId ?? ""), { ownOnly: true });
  return requestCorrection({
    slipId: slip.id,
    lineIndex: b.lineIndex === undefined || b.lineIndex === null ? undefined : Number(b.lineIndex),
    requestedQty: b.requestedQty === undefined || b.requestedQty === null ? undefined : Number(b.requestedQty),
    itemId: typeof b.itemId === "string" ? b.itemId : undefined,
    remove: b.remove === true,
    bags: b.bags === undefined || b.bags === null ? undefined : Number(b.bags),
    itemClass: (b.itemClass ?? undefined) as ItemClass | undefined, // checked in the service
    counts: b.counts && typeof b.counts === "object" ? (b.counts as DrCounts) : undefined,
    reason: String(b.reason ?? ""),
    requestedBy: user.name,
  });
});
