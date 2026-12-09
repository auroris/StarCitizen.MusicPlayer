import { test, expect } from "@playwright/test";
import { mount, calls } from "../../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./MixDesk.page.tsx", import.meta.url)));

test("a strip per layer and the master; only a layer with alternate takes offers them", async ({ page }) => {
  await expect(page.locator(".strip strong")).toHaveText(["L1", "L2", "Master"]);
  await expect(page.getByRole("combobox", { name: "L2 take" }).locator("option")).toHaveText(["T1", "T2"]);
  await expect(page.getByRole("combobox", { name: "L1 take" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Return L1 gain/ })).toBeHidden();
});

test("the master's meters show both channels and CLIP lights when either peaks", async ({ page }) => {
  const left = page.getByLabel("Master level left"), right = page.getByLabel("Master level right"), light = page.locator("#clip-light");
  for (const [l, r] of [[1, 0.4], [0.2, 1], [0, 0]]) {
    await page.evaluate(([l, r]) => { window.peaks = { left: l, right: r }; window.frameClock.wake(); }, [l, r]);
    await expect(left).toHaveAttribute("style", new RegExp(`height: ${l * 100}%`));
    await expect(right).toHaveAttribute("style", new RegExp(`height: ${r * 100}%`));
    await expect(light).toHaveClass(l >= 1 || r >= 1 ? /\bover\b/ : /^clip-light$/);
  }
});

test("a layer's level set by the listener shows R, which gives it back", async ({ page }) => {
  const fader = page.getByRole("slider", { name: "L1 gain" });
  await fader.focus();
  await page.keyboard.press("ArrowUp");
  const release = page.getByRole("button", { name: "Return L1 gain to game control" });
  await expect(release).toBeVisible();
  await release.click();
  await expect(release).toBeHidden();
  expect(await calls(page)).toEqual([["level", 1, -0.5], ["release", 1]]);
});

test("Mute and Solo light once pressed; a take is picked by its select", async ({ page }) => {
  await page.getByRole("button", { name: "L1 Mute" }).click();
  await page.getByRole("button", { name: "L2 Solo" }).click();
  await expect(page.getByRole("button", { name: "L1 Mute" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "L2 Solo" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".strip").nth(0)).toHaveClass(/is-muted/);
  await page.getByRole("combobox", { name: "L2 take" }).selectOption("T2");
  expect(await calls(page)).toEqual([["mute", 1], ["solo", 2], ["take", 2, 21]]);
});
