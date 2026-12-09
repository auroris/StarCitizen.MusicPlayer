import { test, expect } from "@playwright/test";
import { mount, calls } from "../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./Segmented.page.tsx", import.meta.url)));

test("segmented radios select one option within their group, by click or arrow keys", async ({ page }) => {
  const group = page.getByRole("radiogroup", { name: "View" });
  await expect(group.getByRole("radio", { name: "Library" })).toBeChecked();
  await expect(group.getByRole("radio", { name: "Off" })).toBeDisabled();
  await group.getByRole("radio", { name: "Music Logic" }).click();
  await expect(group.getByRole("radio", { name: "Music Logic" })).toBeChecked();
  await expect(group.getByRole("radio", { name: "Library" })).not.toBeChecked();
  await page.keyboard.press("ArrowLeft");
  await expect(group.getByRole("radio", { name: "Library" })).toBeChecked();
  expect(await calls(page)).toEqual([["view", "live"], ["view", "library"]]);
});

test("segmented checkboxes report all chosen ids, including none", async ({ page }) => {
  const group = page.getByRole("group", { name: "Show" });
  await group.getByRole("checkbox", { name: "System" }).click();
  await group.getByRole("checkbox", { name: "Yours" }).click();
  await group.getByRole("checkbox", { name: "System" }).click();
  expect(await calls(page)).toEqual([["kinds", ["yours", "system"]], ["kinds", ["system"]], ["kinds", []]]);
  await expect(group.getByRole("checkbox", { checked: true })).toHaveCount(0);
});
