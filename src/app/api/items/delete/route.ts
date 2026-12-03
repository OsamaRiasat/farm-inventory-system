import { handler } from "@/server/route";
import { deleteItems } from "@/server/services/setup";

/** Deletes the given items that were never used; used ones are kept and named in `kept` (T08). */
export const POST = handler("admin", async ({ body, user }) => deleteItems({ ids: (await body()).ids, by: user.name }));
