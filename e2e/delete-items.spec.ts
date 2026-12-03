// T08: the Admin deletes items, one from the edit drawer or many at once. Only items nothing ever used are
// deleted; used items (and Eggs, which the Daily Report needs) stay and are named back. History is never deleted.
import { expect, test } from "@playwright/test";
import { today } from "@/lib/dates";
import { db } from "@/server/db";
import { approveItemRequest, deleteItems, listItemRequests, requestItem, saveItem } from "@/server/services/setup";
import { saveIGP } from "@/server/services/slips";
import { stock, testFarm, testFarmUser, unique } from "./db";
import { DEMO_PASSWORD, signIn } from "./helpers";

// One at a time: two item adds at once race for the next Item No.
const newItems = async (...names: string[]) => {
  const out = [];
  for (const n of names) out.push(await newItem(n));
  return out;
};
const newItem = (name: string) =>
  saveItem({ name, nameUr: "آزمائش", aliases: [], category: "Shed Items", unit: "QTY", isFeed: false, active: true, by: "Admin" });

test("only never-used items are deleted; used ones and Eggs are kept and named; each delete is audited", async () => {
  const farmId = await testFarm();
  const [a, b, used] = await newItems(unique("Zz del a"), unique("Zz del b"), unique("Zz del used"));
  await saveIGP({
    date: today(), time: "12:00", preparedBy: "Test", farmId, idempotencyKey: unique(), paperNo: unique(),
    source: { kind: "supplier", ms: "X" },
    lines: [{ itemId: used.id, qtyChallan: 3, qtyReceived: 3 }],
  });
  const eggs = await db().item.findFirstOrThrow({ where: { name: { equals: "Eggs", mode: "insensitive" } } });

  const r = await deleteItems({ ids: [a.id, b.id, used.id, eggs.id, a.id, "no-such-item"], by: "Admin" });
  expect(r.deleted).toBe(2);
  expect(r.kept.sort()).toEqual([used.name, eggs.name].sort());
  expect(await db().item.count({ where: { id: { in: [a.id, b.id] } } })).toBe(0);
  expect(await db().item.count({ where: { id: { in: [used.id, eggs.id] } } })).toBe(2);
  expect(await stock(farmId, used.id)).toBe(3);
  const audit = await db().auditEntry.findMany({ where: { action: "delete_item", recordId: { in: [a.id, b.id, used.id] } } });
  expect(audit.map((e) => e.recordNo).sort()).toEqual([a.name, b.name].sort());

  // The name is free again.
  expect((await newItem(a.name)).name).toBe(a.name);
});

test("an approved request's item can be deleted if unused; the request stays, no longer pointing at it", async () => {
  const farmId = await testFarm();
  const request = await requestItem({ name: unique("Zz asked"), nameUr: "", category: "Shed Items", unit: "QTY", farmId, requestedBy: "Farm" });
  const item = await approveItemRequest({
    requestId: request.id,
    item: { name: request.name, nameUr: "آزمائش", aliases: [], category: "Shed Items", unit: "QTY", isFeed: false, active: true },
    by: "Admin",
  });
  expect((await deleteItems({ ids: [item.id], by: "Admin" })).deleted).toBe(1);
  const [after] = await listItemRequests({ farmId });
  expect(after).toMatchObject({ id: request.id, status: "approved" });
  expect(after.itemId).toBeUndefined();
});

test("only the Admin can delete items; an empty list is refused", async ({ playwright, baseURL }) => {
  const farmId = await testFarm();
  await testFarmUser(farmId);
  const item = await newItem(unique("Zz farm try"));
  const farm = await playwright.request.newContext({ baseURL });
  expect((await farm.post("/api/auth/login", { data: { username: farmId, password: DEMO_PASSWORD } })).ok()).toBe(true);
  expect((await farm.post("/api/items/delete", { data: { ids: [item.id] } })).status()).toBe(404);
  expect(await db().item.count({ where: { id: item.id } })).toBe(1);

  const admin = await playwright.request.newContext({ baseURL });
  expect((await admin.post("/api/auth/login", { data: { username: "admin", password: DEMO_PASSWORD } })).ok()).toBe(true);
  expect((await admin.post("/api/items/delete", { data: { ids: [] } })).status()).toBe(400);
  const ok = await admin.post("/api/items/delete", { data: { ids: [item.id] } });
  expect(await ok.json()).toEqual({ deleted: 1, kept: [] });
});

test("A9: select rows by keyboard, Delete selected, confirm; the drawer deletes one and names a used item", async ({ page }) => {
  const tag = unique("Zzbulk");
  const farmId = await testFarm();
  const [a, b, used] = await newItems(`${tag} one`, `${tag} two`, `${tag} used`);
  await saveIGP({
    date: today(), time: "12:00", preparedBy: "Test", farmId, idempotencyKey: unique(), paperNo: unique(),
    source: { kind: "supplier", ms: "X" },
    lines: [{ itemId: used.id, qtyChallan: 1, qtyReceived: 1 }],
  });

  await signIn(page, { role: "admin" });
  await page.goto("/admin/setup/items");
  await page.locator("input[data-search]:visible").fill(tag);
  await expect(page.locator("tbody tr:visible")).toHaveCount(3);

  // Space on a focused box selects it; Enter on the box doesn't open the edit drawer.
  await page.locator(`[data-select-item="${a.id}"]`).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.locator(`[data-select-item="${b.id}"]`).check();
  await expect(page.getByText("2 selected")).toBeVisible();

  await page.getByRole("button", { name: /Delete selected/ }).click();
  const confirm = page.locator("dialog[open]");
  await expect(confirm).toContainText("Delete 2 item(s)?");
  await expect(confirm.getByRole("button", { name: /Keep/ })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toContainText("2 item(s) deleted.");
  await expect(page.locator("tbody tr:visible")).toHaveCount(1);
  expect(await db().item.count({ where: { id: { in: [a.id, b.id] } } })).toBe(0);

  // The used item, from its drawer: kept and named.
  await page.locator("tbody tr:visible").first().click();
  await page.getByRole("dialog").getByRole("button", { name: /Delete item/ }).click();
  await page.locator("dialog[open]").getByRole("button", { name: /^Delete/ }).click();
  await expect(page.getByRole("status")).toContainText("0 item(s) deleted.");
  await expect(page.getByRole("status")).toContainText(`Not deleted (already used — make them Inactive instead): ${used.name}`);
  expect(await db().item.count({ where: { id: used.id } })).toBe(1);
});
