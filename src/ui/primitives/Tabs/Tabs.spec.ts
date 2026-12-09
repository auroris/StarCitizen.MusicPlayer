import { test, expect } from "@playwright/test";
import { mount, calls } from "../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./Tabs.page.tsx", import.meta.url)));

test("a click shows a tab; only the tab shown is in the tab order", async ({ page }) => {
  const tabs = page.getByRole("tablist", { name: "Parts" });
  await tabs.getByRole("tab", { name: "Second" }).click();
  await expect(tabs.getByRole("tab", { name: "Second" })).toHaveAttribute("aria-selected", "true");
  await expect(tabs.getByRole("tab", { name: "First" })).toHaveAttribute("tabindex", "-1");
  expect(await calls(page)).toEqual([["tab", "b"]]);
});

test("the arrows wrap, Home and End go to the ends, and the focus follows", async ({ page }) => {
  const tabs = page.getByRole("tablist", { name: "Parts" });
  await tabs.getByRole("tab", { name: "First" }).focus();
  for (const [key, name] of [["ArrowLeft", "Third"], ["ArrowRight", "First"], ["End", "Third"], ["Home", "First"]]) {
    await page.keyboard.press(key);
    await expect(tabs.getByRole("tab", { name })).toBeFocused();
    await expect(tabs.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
  }
});
