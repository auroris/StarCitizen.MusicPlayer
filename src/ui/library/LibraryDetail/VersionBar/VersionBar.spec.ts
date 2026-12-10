import { test, expect } from "@playwright/test";
import { mount, calls } from "../../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./VersionBar.page.tsx", import.meta.url)));

test("a cue with a few versions has a pill each; previous and next wrap", async ({ page }) => {
  await expect(page.getByRole("button", { name: /^\d+$/ })).toHaveText(["1", "2", "3"]);
  await expect(page.getByRole("button", { name: /^\d+$/, pressed: true })).toHaveText("1");
  await expect(page.getByText("0:05 · 0L", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Previous version" }).click();
  await expect(page.getByRole("button", { name: /^\d+$/, pressed: true })).toHaveText("3");
  await page.getByRole("button", { name: "2", exact: true }).click();
  expect(await calls(page)).toEqual([["select", "s3"], ["select", "s2"]]);
});

test("a cue with many versions has one trigger that opens the pane; one version has neither", async ({ page }) => {
  await page.evaluate(() => (window.versions.value = 9));
  await expect(page.getByRole("button", { name: /^\d+$/ })).toHaveCount(0);
  await page.getByRole("button", { name: /#1 \/ 9/ }).click();
  await page.evaluate(() => (window.versions.value = 1));
  await expect(page.getByText("1 version · 0:05 · 0L", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Previous version" })).toHaveCount(0);
  expect(await calls(page)).toEqual([["pane", "cue"]]);
});

test("history goes back where it can; the pane buttons open their tabs", async ({ page }) => {
  await expect(page.getByRole("button", { name: "Next cue in history" })).toBeDisabled();
  await page.getByRole("button", { name: "Previous cue in history" }).click();
  await page.getByRole("button", { name: /^Versions/ }).click();
  await page.getByRole("button", { name: /^Shared/ }).click();
  expect(await calls(page)).toEqual([["back"], ["pane", "cue"], ["pane", "shared"]]);
});
