import { handler } from "@/server/route";
import { addCategory, listCategories } from "@/server/services/setup";

/** Farm Users read it too: they pick a category when asking for a new item. */
export const GET = handler("user", () => listCategories());
export const POST = handler("admin", async ({ body, user }) => addCategory({ name: String((await body()).name ?? ""), by: user.name }));
