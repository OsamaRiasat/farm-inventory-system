// T17: the Admin creates an item category before any item uses it; the item form and the farms' request form offer it.
import { expect, test } from "@playwright/test";
import { db } from "@/server/db";
import { addCategory, listCategories } from "@/server/services/setup";
import { unique } from "./db";
import { signIn, userPage } from "./helpers";

test("a new category is listed and audited; blank and same-name (any case, also an item's own) are refused", async () => {
  const name = unique("Zz Cat");
  expect(await addCategory({ name: `  ${name} `, by: "Admin" })).toBe(name);
  const all = await listCategories();
  expect(all).toContain(name);
  expect(all).toContain("Current Assets"); // only on items, never created
  expect(await db().auditEntry.count({ where: { action: "add_category", recordId: name } })).toBe(1);

  await expect(addCategory({ name: "  ", by: "Admin" })).rejects.toMatchObject({ id: "err.required" });
  await expect(addCategory({ name: name.toUpperCase(), by: "Admin" })).rejects.toMatchObject({ id: "err.duplicateName" });
  await expect(addCategory({ name: "current assets", by: "Admin" })).rejects.toMatchObject({ id: "err.duplicateName" });

  // Two at once: exactly one wins.
  const twin = unique("Zz Twin");
  const both = await Promise.allSettled([addCategory({ name: twin, by: "A" }), addCategory({ name: twin.toLowerCase(), by: "B" })]);
  expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(both.find((r) => r.status === "rejected")).toMatchObject({ reason: { id: "err.duplicateName" } });
});

test("Admin adds a category with the keyboard and uses it on a new item; a farm can pick it, not create one", async ({ page, browser, baseURL }) => {
  const name = unique("Zz Solar");
  await signIn(page, { role: "admin" });
  await page.goto("/admin/setup/items");
  await page.getByRole("tab", { name: /Categories/ }).click();
  const box = page.getByLabel(/New category/);
  await box.fill(name);
  await box.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: name })).toBeVisible();
  await expect(box).toHaveValue("");
  await expect(box).toBeFocused();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("0");

  await box.fill(name.toLowerCase());
  await box.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "This name is already used" })).toBeVisible();

  // The item form offers it, and the count follows.
  await page.getByRole("button", { name: /Add item/ }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.locator(`datalist option[value="${name}"]`)).toHaveCount(1);
  await drawer.getByLabel(/English/).fill(unique("Zz Panel"));
  await drawer.locator('input[lang="ur"]').fill("آزمائش");
  await drawer.locator("input[list]").fill(name);
  await drawer.getByRole("button", { name: /Save/ }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("1");

  const farm = await userPage(browser, baseURL, { role: "farm", farmId: "aw02" });
  expect(await (await farm.request.get("/api/categories")).json()).toContain(name);
  expect((await farm.request.post("/api/categories", { data: { name: unique("Zz No") } })).status()).toBe(404);
  await farm.goto("/farm/igp/new");
  await farm.getByRole("button", { name: /Request a new item/ }).first().click();
  await expect(farm.locator(`dialog[open] select[name="category"] option[value="${name}"]`)).toHaveCount(1);
  await farm.context().close();
});
