import { test, expect, type Page } from "@playwright/test";
import { mount } from "../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./VersionManager.page.tsx", import.meta.url)));
const manager = (page: Page) => page.getByRole("dialog", { name: "Manage versions" });
const list = (page: Page) => manager(page).getByRole("radiogroup", { name: "Saved versions" });
const row = (page: Page, name: string) => list(page).getByRole("radio", { name });

test("the open version is selected, newest label first, and cannot be removed", async ({ page }) => {
  await expect(manager(page).getByText("3 saved")).toBeVisible();
  await expect(list(page).getByRole("radio")).toHaveText([/PTU\s*4\.2\.0/, /LIVE\s*4\.1\.0/, /LIVE\s*4\.0\.1/]);
  await expect(row(page, "LIVE 4.1.0")).toBeChecked();
  await expect(list(page).getByRole("button", { name: "Remove LIVE / 4.1.0" })).toBeDisabled();
  await expect(manager(page).getByRole("button", { name: "Done" })).toBeVisible();
});

test("a click selects a row but not through its buttons; arrow keys move the selection and the focus, round the list", async ({ page }) => {
  await row(page, "PTU 4.2.0").click();
  await expect(row(page, "PTU 4.2.0")).toBeChecked();
  await expect(manager(page).getByRole("button", { name: "Open PTU 4.2" })).toBeVisible();
  // Compare on the LIVE row compares with it, without selecting it.
  await list(page).getByRole("button", { name: "Compare", exact: true }).first().click();
  await expect(row(page, "PTU 4.2.0")).toBeChecked();
  await expect(manager(page).getByText("Highlight additions in")).toBeVisible();
  await expect(list(page).getByRole("button", { name: "Comparing ✓" })).toBeVisible();
  await manager(page).getByRole("button", { name: "Clear" }).click();
  await expect(manager(page).getByText(/^No baseline selected/)).toBeVisible();
  await row(page, "PTU 4.2.0").press("ArrowUp");
  await expect(row(page, "LIVE 4.0.1")).toBeChecked();
  await expect(row(page, "LIVE 4.0.1")).toBeFocused();
  await row(page, "LIVE 4.0.1").press("ArrowDown");
  await expect(row(page, "PTU 4.2.0")).toBeChecked();
  await expect(row(page, "PTU 4.2.0")).toBeFocused();
});

test("removing takes a second click, the focus staying on the button, and says what is lost", async ({ page }) => {
  const remove = list(page).getByRole("button", { name: "Remove PTU / 4.2.0" });
  await remove.focus();
  await page.keyboard.press("Enter");
  const confirm = list(page).getByRole("button", { name: "Confirm: Remove PTU / 4.2.0" });
  await expect(confirm).toHaveText("Remove?");
  await expect(confirm).toBeFocused();
  await expect(manager(page).getByRole("status")).toHaveText(/cannot be recovered without an exported copy/);
  await page.keyboard.press("Enter");
  await expect(manager(page).getByText("2 saved")).toBeVisible();
  await expect(manager(page).getByRole("status")).toHaveText("Removed PTU / 4.2.0");
});

test("a double-click opens a version; applying a comparison tells the Library and closes", async ({ page }) => {
  await row(page, "LIVE 4.0.1").dblclick();
  await expect(manager(page)).toBeHidden();
  expect(await page.evaluate(() => window.opened)).toEqual(["old"]);
  await page.evaluate(() => window.vmDialog.openManager());
  await list(page).getByRole("button", { name: "Compare", exact: true }).last().click();
  await manager(page).getByRole("button", { name: "Apply comparison" }).click();
  await expect(manager(page)).toBeHidden();
  expect(await page.evaluate(() => window.compared)).toEqual([null, "LIVE / 4.0.1"]);
});

test("Escape and both Close buttons close it", async ({ page }) => {
  await page.keyboard.press("Escape");
  await expect(manager(page)).toBeHidden();
  await page.evaluate(() => window.vmDialog.openManager());
  await manager(page).getByRole("button", { name: "Close" }).first().click();
  await expect(manager(page)).toBeHidden();
  await page.evaluate(() => window.vmDialog.openManager());
  await manager(page).getByRole("button", { name: "Close" }).last().click();
  await expect(manager(page)).toBeHidden();
});
