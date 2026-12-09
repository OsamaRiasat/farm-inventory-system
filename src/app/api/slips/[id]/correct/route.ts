import type { CorrectionInput } from "@/lib/api/types";
import { handler } from "@/server/route";
import { correctSlip } from "@/server/services/corrections";

export const POST = handler<{ id: string }>("admin", async ({ params, body, user }) => {
  const b = (await body()) as Partial<CorrectionInput>;
  return correctSlip({
    slipId: params.id,
    lines: Array.isArray(b.lines) ? b.lines : [],
    add: Array.isArray(b.add) ? b.add : undefined,
    remove: Array.isArray(b.remove) ? b.remove.map(Number) : undefined,
    header: b.header && typeof b.header === "object" ? b.header : undefined,
    counts: b.counts && typeof b.counts === "object" ? b.counts : undefined,
    reason: String(b.reason ?? ""),
    requestId: typeof b.requestId === "string" ? b.requestId : undefined,
    by: user.name,
  });
});
