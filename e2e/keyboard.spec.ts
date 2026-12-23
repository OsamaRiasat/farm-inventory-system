// Keyboard-first entry on the slip screens (docs/kb/05-keyboard-entry.md).
import { expect, test } from "@playwright/test";
import { focused, signIn } from "./helpers";

test.beforeEach(async ({ page }) => {
  await signIn(page, { role: "farm", farmId: "aw02" });
});

test("OGP: item search → qty → weight → new line → Remarks → Save, without the mouse", async ({ page }) => {
  await page.goto("/farm/ogp/new");
  const item = page.locator('[data-kind="item"]').first();
  await item.focus();
  await page.keyboard.type("belt a-88");
  await expect(page.locator('li[role="option"]').first()).toContainText("Fan belt A-88");
  await page.keyboard.press("Enter");
  await expect(page.locator('input[name="lines.0.item"]')).toHaveValue("fan-belt-88a");
  expect(await focused(page)).toBe("lines.0.qty");

  await page.keyboard.type("300");
  await expect(page.getByText(/Only \d+ in stock/)).toBeVisible();
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("lines.0.class");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("lines.0.weight");
  await page.keyboard.press("Enter");
  await expect(page.locator('input[name$=".item"]')).toHaveCount(2);
  expect(await focused(page)).toBe("item");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("remarks");
  await page.keyboard.type("ڈرائیور کل واپس لائے گا");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("save");
});

test("Alt+N adds a line, Alt+Backspace removes it", async ({ page }) => {
  await page.goto("/farm/ogp/new");
  await page.locator('input[name="lines.0.qty"]').focus();
  await page.keyboard.press("Alt+KeyN");
  await expect(page.locator('input[name$=".item"]')).toHaveCount(2);
  await page.keyboard.press("Alt+Backspace");
  await expect(page.locator('input[name$=".item"]')).toHaveCount(1);
});

test("IGP header: starts on No.; Enter moves No. → Date → Bilty → Truck → Driver", async ({ page }) => {
  await page.goto("/farm/igp/new");
  await expect.poll(() => focused(page)).toBe("paperNo");
  await page.keyboard.type("9010");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("date");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("biltyNo");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("truckNo");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("driverName");
});

test("SIS: Ctrl+S shows before → after from live stock, focus on Confirm, Esc closes", async ({ page }) => {
  await page.goto("/farm/sis/new");
  await page.locator('[data-kind="item"]').first().focus();
  await page.keyboard.type("diesel");
  await expect(page.locator('li[role="option"]').first()).toContainText("Diesel Stock");
  await page.keyboard.press("Enter");
  await page.keyboard.type("5");
  await page.keyboard.press("Control+s");
  const sheet = page.locator("dialog[open]");
  await expect(sheet).toContainText("Diesel Stock");
  await expect(sheet).toContainText(/→/);
  await expect(sheet.getByRole("button", { name: /Confirm and save/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
});

test("SIS: Enter skips the − Issue / + Add toggle; Space flips a line to + Add (no stock limit, summary shows it)", async ({ page }) => {
  await page.goto("/farm/sis/new");
  await page.locator('[data-kind="item"]').first().focus();
  await page.keyboard.type("diesel");
  await expect(page.locator('li[role="option"]').first()).toContainText("Diesel Stock");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("lines.0.qty"); // the toggle is passed by
  await page.keyboard.type("999999");
  await expect(page.getByText(/Only [\d,]+ in stock/)).toBeVisible();

  await page.keyboard.press("Shift+Tab");
  const toggle = page.locator('button[data-dir]:visible').first();
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("data-dir", "out");
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("data-dir", "in");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/Only [\d,]+ in stock/)).toHaveCount(0);

  await page.keyboard.press("Control+s");
  const sheet = page.locator("dialog[open]");
  await expect(sheet).toContainText("+999,999 added");
  await expect(sheet.getByRole("button", { name: /Confirm and save/ })).toBeEnabled();
  await page.keyboard.press("Escape");
  await toggle.click(); // back to Issue: the stock rule is back
  await expect(toggle).toHaveAttribute("data-dir", "out");
  await expect(page.getByText(/Only [\d,]+ in stock/)).toBeVisible();
});

test("Receive transfer: Received all, more than sent is blocked, less is amber", async ({ page }) => {
  await page.goto("/farm");
  await page.getByRole("link", { name: /AW-Hatchery · OGP-\d{4}/ }).click(); // number depends on the random demo history
  await page.getByRole("button", { name: /Received all/ }).click();
  const trays = page.locator('input[name="lines.0.qtyReceived"]');
  await expect(trays).toHaveValue("9,000");
  await trays.fill("9500");
  await expect(page.getByText("Cannot receive more than 9,000")).toBeVisible();
  await trays.fill("8997");
  await expect(page.getByText("Short by 3")).toBeVisible();
});

test("home keys: 3 opens SIS, ? lists shortcuts, g s goes to Slips", async ({ page }) => {
  await page.goto("/farm");
  await expect(page.getByText("Today's slips")).toBeVisible();
  await page.keyboard.press("?");
  await expect(page.locator("dialog[open]")).toContainText("Keyboard shortcuts");
  await page.keyboard.press("Escape");
  await page.keyboard.press("3");
  await expect(page).toHaveURL(/\/farm\/sis\/new$/);
  await page.goto("/farm");
  await expect(page.getByText("Today's slips")).toBeVisible();
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await expect(page).toHaveURL(/\/farm\/slips$/);
});

test("IGP: Feed All gets a Bags box after Qty Received (Enter goes through it); other items have none", async ({ page }) => {
  await page.goto("/farm/igp/new");
  await page.locator('[data-kind="item"]').first().focus();
  await page.keyboard.type("gloves");
  await expect(page.locator('li[role="option"]').first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator('input[name="lines.0.bags"]')).toHaveCount(0);
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("lines.0.class");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("lines.0.weight");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("item");

  await page.keyboard.type("feed all");
  await expect(page.locator('li[role="option"]').first()).toContainText("Feed All");
  await page.keyboard.press("Enter");
  await expect(page.locator('input[name="lines.1.item"]')).toHaveValue("feed-all");
  await page.keyboard.type("2500");
  await page.keyboard.press("Enter");
  await page.keyboard.type("2500");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("lines.1.bags");
  await page.keyboard.type("5x0");
  await expect(page.locator('input[name="lines.1.bags"]')).toHaveValue("50");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("lines.1.class");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("lines.1.weight");
  await page.keyboard.press("Enter");
  await expect(page.locator('input[name$=".item"]')).toHaveCount(3);
});

test("SIS: Feed All without Bags is refused under the box; with Bags the summary and the print show them", async ({ page }) => {
  await page.goto("/farm/sis/new");
  await page.locator('input[name="paperNo"]').fill(`B${Date.now().toString().slice(-6)}`);
  await page.locator('[data-kind="item"]').first().focus();
  await page.keyboard.type("feed all");
  await expect(page.locator('li[role="option"]').first()).toContainText("Feed All");
  await page.keyboard.press("Enter");
  await page.keyboard.type("100");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("lines.0.bags");
  await page.keyboard.press("Control+s");
  await page.locator("dialog[open]").getByRole("button", { name: /Confirm and save/ }).click();
  await expect(page.getByText("Enter the number of bags").first()).toBeVisible();
  await expect(page.locator('input[name="lines.0.bags"]')).toHaveAttribute("aria-invalid", "true");

  await page.locator('input[name="lines.0.bags"]').fill("2");
  await page.keyboard.press("Control+s");
  const sheet = page.locator("dialog[open]");
  await expect(sheet).toContainText("2 bags");
  await sheet.getByRole("button", { name: /Confirm and save/ }).click();
  await page.getByRole("link", { name: /^Print/ }).click();
  const frame = page.locator(".print-frame");
  await expect(frame.getByRole("columnheader", { name: /Bags/ })).toBeVisible();
  await expect(frame.locator("tbody tr").first()).toContainText("100 KG");
  await expect(frame.locator("tbody tr").first().locator("td").nth(3)).toHaveText("2");
});

test("SIS: Class by keyboard (letter picks, Enter moves on), saved, on the slip, in My slips' filter", async ({ page }) => {
  await page.goto("/farm/sis/new");
  const no = `C${Date.now().toString().slice(-6)}`;
  await page.locator('input[name="paperNo"]').fill(no);
  await page.locator('[data-kind="item"]').first().focus();
  await page.keyboard.type("diesel");
  await expect(page.locator('li[role="option"]').first()).toContainText("Diesel Stock");
  await page.keyboard.press("Enter");
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("lines.0.class");
  await page.keyboard.type("T");
  await expect(page.locator('select[name="lines.0.class"]')).toHaveValue("temporary");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("lines.0.folio");
  await page.keyboard.press("Control+s");
  await page.locator("dialog[open]").getByRole("button", { name: /Confirm and save/ }).click();
  await page.getByRole("link", { name: /^View/ }).click();
  await expect(page.getByRole("columnheader", { name: /Class/ })).toBeVisible();
  await expect(page.locator("table:visible tbody tr").first()).toContainText("Temporary");

  await page.goto("/farm/slips");
  await page.locator("[data-search]:visible").fill(no);
  const row = page.locator("li:visible", { hasText: no });
  await expect(row).toContainText("Temporary");
  await page.locator("select[data-class-select]:visible").selectOption("permanent");
  await expect(row).toHaveCount(0);
  await page.locator("select[data-class-select]:visible").selectOption("temporary");
  await expect(row).toHaveCount(1);
});
