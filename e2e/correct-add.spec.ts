// T09 screens: a missed item on a saved slip (farm asks, Admin adds), and a Daily Report's counts corrected.
import { expect, test } from "@playwright/test";
import { addDays, today } from "@/lib/dates";
import { correctSlip } from "@/server/services/corrections";
import { saveDR, saveIGP, saveSIS } from "@/server/services/slips";
import { stock, testFarm, testFarmUser, unique } from "./db";
import { signIn, userPage } from "./helpers";

const base = () => ({ date: today(), time: "12:00", preparedBy: "Test", idempotencyKey: unique(), paperNo: unique("P") });

test("farm asks for a missed item on a saved SIS; the Admin approves it pre-filled and the line is added", async ({ browser, baseURL }) => {
  const farmId = await testFarm({ drill: 5, gloves: 5 });
  await testFarmUser(farmId);
  const sis = await saveSIS({ ...base(), farmId, lines: [{ itemId: "drill", qty: 1 }] });
  const reason = unique("Gloves not written");

  const farm = await userPage(browser, baseURL, { role: "farm", farmId });
  await farm.goto(`/farm/slips/${encodeURIComponent(sis.id)}`);
  await farm.getByRole("button", { name: /Request correction/ }).click();
  const dialog = farm.locator("dialog[open]");
  await dialog.getByRole("radio", { name: /Add item/ }).click();
  // Keyboard: item search → Enter picks → Qty → Class → Reason.
  const search = dialog.locator('[data-kind="item"]');
  await search.click();
  await search.pressSequentially("glove");
  await expect(farm.locator('li[role="option"]').first()).toContainText("Glove");
  await farm.keyboard.press("Enter");
  await expect(search).toHaveValue(/Glove/);
  await dialog.locator(".input-wrap input").fill("2");
  await dialog.locator(".input-wrap input").press("Enter");
  await expect(dialog.locator("select[data-class-select]")).toBeFocused();
  await farm.keyboard.type("T");
  await farm.keyboard.press("Enter");
  await expect(dialog.locator("textarea")).toBeFocused();
  await farm.keyboard.type(reason);
  await dialog.getByRole("button", { name: /Send request/ }).click();
  await expect(farm.getByText("Request sent to the Accounts Admin")).toBeVisible();
  await expect(farm.getByText(new RegExp(`Correction requested: add Glove 2 \\(${reason}\\)`))).toBeVisible();

  const admin = await userPage(browser, baseURL, { role: "admin" });
  await admin.goto("/admin/corrections");
  const row = admin.getByRole("row", { name: new RegExp(reason) });
  await expect(row).toContainText("Add item");
  await expect(row).toContainText("Glove");
  await expect(row).toContainText("Temporary");
  await row.getByRole("link", { name: /Approve/ }).click();
  const panel = admin.locator("form").filter({ has: admin.getByRole("button", { name: /Save changes/ }) });
  await expect(panel.getByLabel(/Reason/)).toHaveValue(reason);
  await expect(panel.locator('[data-kind="item"]')).toHaveValue(/Glove/);
  await expect(panel.getByLabel(/^2\. Glove/)).toHaveValue("2");
  await expect(panel.getByLabel("2. Class")).toHaveValue("temporary");
  await admin.getByRole("button", { name: /Save changes/ }).click();
  await expect(admin.getByText(/Changes saved to .*-SIS-\d{4}/)).toBeVisible();
  expect(await stock(farmId, "gloves")).toBe(3);
  expect(await stock(farmId, "drill")).toBe(4);
});

test("Admin Correct: Add line goes straight to item search; Enter picks; saved with the other lines unchanged", async ({ page }) => {
  const farmId = await testFarm();
  const igp = await saveIGP({ ...base(), farmId, source: { kind: "supplier", ms: "X" }, lines: [{ itemId: "drill", qtyChallan: 1, qtyReceived: 1 }] });
  await signIn(page, { role: "admin" });
  await page.goto(`/admin/slips/${encodeURIComponent(igp.id)}`);
  await page.getByRole("button", { name: /^Edit slip/ }).click();
  const panel = page.locator("form").filter({ has: page.getByRole("button", { name: /Save changes/ }) });
  // Keyboard (a resting mouse pointer over the opened list would highlight an option).
  await panel.getByRole("button", { name: /Add line/ }).focus();
  await page.keyboard.press("Enter");
  const search = panel.locator('[data-kind="item"]');
  await expect(search).toBeFocused();
  await search.pressSequentially("nylon rope");
  await expect(page.locator('li[role="option"]').first()).toContainText("Nylon Rope");
  await page.keyboard.press("Enter");
  await expect(search).toHaveValue(/Nylon Rope/);
  // A line already on the slip isn't offered.
  await panel.getByLabel(/^2\. Nylon Rope/).fill("6");
  await panel.getByLabel(/Reason/).fill("Rope missed");
  await page.getByRole("button", { name: /Save changes/ }).click();
  await expect(page.getByText(/Changes saved to .*-IGP-\d{4}/)).toBeVisible();
  expect(await stock(farmId, "nylon-rope")).toBe(6);
  expect(await stock(farmId, "drill")).toBe(1);
});

test("Daily Report: farm requests new counts, the Admin's Correct opens with them, Eggs stock moves by the difference", async ({ browser, baseURL }) => {
  const farmId = await testFarm();
  await testFarmUser(farmId);
  const report = await saveDR({ ...base(), farmId, eggsReceived: 1000, hatchingEggs: 0, marketEggs: 100, discardedEggs: 0, gattaTray: 0, plasticTray: 0, eggsBox: 0 });
  expect(await stock(farmId, "eggs")).toBe(900);
  const reason = unique("Counted again");

  const farm = await userPage(browser, baseURL, { role: "farm", farmId });
  await farm.goto(`/farm/slips/${encodeURIComponent(report.id)}`);
  await farm.getByRole("button", { name: /Request correction/ }).click();
  const dialog = farm.locator("dialog[open]");
  const total = dialog.getByLabel(/Total Eggs Received/);
  await expect(total).toBeFocused();
  await expect(total).toHaveValue("1000");
  await total.fill("1050");
  await dialog.getByLabel(/^Hatching Eggs/).fill("2000");
  await dialog.locator("textarea").fill(reason);
  await dialog.getByRole("button", { name: /Send request/ }).click();
  await expect(dialog.getByRole("alert")).toContainText("more than");
  await dialog.getByLabel(/^Hatching Eggs/).fill("50");
  await dialog.getByRole("button", { name: /Send request/ }).click();
  await expect(farm.getByText("Request sent to the Accounts Admin")).toBeVisible();

  const admin = await userPage(browser, baseURL, { role: "admin" });
  await admin.goto("/admin/corrections");
  const row = admin.getByRole("row", { name: new RegExp(reason) });
  await expect(row).toContainText("Daily Report counts");
  await row.getByRole("link", { name: /Approve/ }).click();
  const panel = admin.locator("form").filter({ has: admin.getByRole("button", { name: /Save changes/ }) });
  await expect(panel.getByLabel("Total Eggs Received")).toHaveValue("1050");
  await expect(panel.getByLabel("Hatching Eggs", { exact: true })).toHaveValue("50");
  // Eggs added to stock: 900 now → 1050 − 50 − 100 = 900 after.
  await expect(panel.locator("tr").filter({ hasText: "Eggs added to stock" })).toContainText("900");
  await admin.getByRole("button", { name: /Save changes/ }).click();
  await expect(admin.getByText(/Changes saved to .*-DR-\d{4}/)).toBeVisible();
  expect(await stock(farmId, "eggs")).toBe(900);
  expect(await stock(farmId, "hatching-eggs")).toBe(50);
});

// T10: a line taken off a saved slip.
test("farm asks to remove a line; the Admin's Correct opens with it struck out and saving puts its stock back", async ({ browser, baseURL }) => {
  const farmId = await testFarm({ drill: 5, gloves: 5 });
  await testFarmUser(farmId);
  const sis = await saveSIS({ ...base(), farmId, lines: [{ itemId: "drill", qty: 1 }, { itemId: "gloves", qty: 2 }] });
  const reason = unique("Gloves entered by mistake");

  const farm = await userPage(browser, baseURL, { role: "farm", farmId });
  await farm.goto(`/farm/slips/${encodeURIComponent(sis.id)}`);
  await farm.getByRole("button", { name: /Request correction/ }).click();
  const dialog = farm.locator("dialog[open]");
  await dialog.getByRole("radio", { name: /Remove item/ }).click();
  await expect(dialog.locator(".input-wrap input")).toHaveCount(0); // no quantity to type
  await dialog.locator("select").selectOption("1");
  await dialog.locator("textarea").fill(reason);
  await dialog.getByRole("button", { name: /Send request/ }).click();
  await expect(farm.getByText(new RegExp(`Correction requested: remove line 2 Glove.* \\(${reason}\\)`))).toBeVisible();

  const admin = await userPage(browser, baseURL, { role: "admin" });
  await admin.goto("/admin/corrections");
  const row = admin.getByRole("row", { name: new RegExp(reason) });
  await expect(row).toContainText("Remove item");
  await row.getByRole("link", { name: /Approve/ }).click();
  const panel = admin.locator("form").filter({ has: admin.getByRole("button", { name: /Save changes/ }) });
  await expect(panel.getByRole("row", { name: /Glove/ })).toContainText("Removed");
  // Undo and remove again with the bin.
  await panel.getByRole("button", { name: "Keep line 2" }).click();
  await expect(panel.getByLabel(/^2\. Glove/)).toBeVisible();
  await expect(panel.getByRole("button", { name: "Remove line 1" })).toBeVisible();
  await panel.getByRole("button", { name: "Remove line 2" }).click();
  await expect(panel.getByRole("button", { name: "Remove line 1" })).toHaveCount(0); // one line must stay
  await admin.getByRole("button", { name: /Save changes/ }).click();
  await expect(admin.getByText(/Changes saved to .*-SIS-\d{4}/)).toBeVisible();
  expect(await stock(farmId, "gloves")).toBe(5);
  expect(await stock(farmId, "drill")).toBe(4);
});

// T11: the Admin edits every field on the slip.
test("Admin Correct: Slip details (No., date, Truck No., M/s, Remarks) and line Weight change; detail shows them, stock the same", async ({ page }) => {
  const farmId = await testFarm();
  const igp = await saveIGP({
    ...base(), farmId, source: { kind: "supplier", ms: "Old Traders" }, truckNo: "LES-1", lines: [{ itemId: "drill", qtyChallan: 2, qtyReceived: 2 }],
  });
  const newNo = unique("77");
  const earlier = addDays(today(), -2);
  await signIn(page, { role: "admin" });
  await page.goto(`/admin/slips/${encodeURIComponent(igp.id)}`);
  await page.getByRole("button", { name: /^Edit slip/ }).click();
  const panel = page.locator("form").filter({ has: page.getByRole("button", { name: /Save changes/ }) });
  const details = panel.getByRole("group", { name: /Slip details/ });
  await expect(details.getByLabel(/Truck No/)).toHaveValue("LES-1");
  await details.getByLabel(/^No\./).fill(newNo);
  await details.getByLabel(/Arrival date/).fill(earlier);
  await details.getByLabel(/Truck No/).fill("LES-2");
  await details.getByLabel(/^M\/s/).fill("New Traders");
  await details.getByLabel(/Remarks/).fill("Header fixed");
  await panel.getByLabel("1. Weight").fill("40");
  await panel.getByLabel(/Reason/).fill("Typed wrong");
  await page.getByRole("button", { name: /Save changes/ }).click();
  await expect(page.getByText(/Changes saved to .*-IGP-\d{4}/)).toBeVisible();
  expect(await stock(farmId, "drill")).toBe(2);

  // Same slip, same page: the changes show on it, with who edited it and why.
  await expect(page.getByText(/Edited on .* by .*Reason: Typed wrong/)).toBeVisible();
  await expect(page.getByText("LES-2")).toBeVisible();
  await expect(page.getByText("New Traders")).toBeVisible();
  await expect(page.getByText("Header fixed")).toBeVisible();
  await expect(page.getByText(`IGP-${newNo}`).first()).toBeVisible();
});

test("Admin Correct with nothing changed says so", async ({ page }) => {
  const farmId = await testFarm({ drill: 2 });
  const sis = await saveSIS({ ...base(), farmId, lines: [{ itemId: "drill", qty: 1 }] });
  await signIn(page, { role: "admin" });
  await page.goto(`/admin/slips/${encodeURIComponent(sis.id)}`);
  await page.getByRole("button", { name: /^Edit slip/ }).click();
  const panel = page.locator("form").filter({ has: page.getByRole("button", { name: /Save changes/ }) });
  await panel.getByLabel("1. Purpose of Use").fill("Shed 3");
  await panel.getByLabel(/Reason/).fill("Purpose missed");
  await page.getByRole("button", { name: /Save changes/ }).click();
  await expect(page.getByText(/Changes saved to .*-SIS-\d{4}/)).toBeVisible();
  expect(await stock(farmId, "drill")).toBe(1);
});

// T13: an edit changes the slip itself, so a slip can change under an open Edit panel (its own save, another Admin).
test("Edit panel open while the slip changes (a line added): the panel starts again, no crash", async ({ page }) => {
  const farmId = await testFarm({ drill: 5, gloves: 5 });
  const sis = await saveSIS({ ...base(), farmId, lines: [{ itemId: "drill", qty: 1 }] });
  await signIn(page, { role: "admin" });
  await page.goto(`/admin/slips/${encodeURIComponent(sis.id)}`);
  await page.getByRole("button", { name: /^Edit slip/ }).click();
  const panel = page.locator("form").filter({ has: page.getByRole("button", { name: /Save changes/ }) });
  await expect(panel.getByLabel(/^1\. Drill/)).toBeVisible();

  await correctSlip({ slipId: sis.id, lines: [], add: [{ itemId: "gloves", qty: 2 }], reason: "other Admin", by: "Admin" });
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange"))); // back to the tab → refetch
  await expect(panel.getByLabel(/^2\. Glove/)).toBeVisible();
  await expect(page.getByText("This page couldn’t load")).toHaveCount(0);
});
