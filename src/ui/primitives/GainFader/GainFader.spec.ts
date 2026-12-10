import { test, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { mount, calls } from "../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./GainFader.page.tsx", import.meta.url)));

// Presses on `slider`'s thumb and drags it right a pixel at a time until
// `until(value)` holds (or back where it began, with `back`), then lets go.
async function drag(page: Page, slider: Locator, { until = (_: string): boolean => false, back = false } = {}) {
  const box = (await slider.boundingBox())!;
  const value = Number(await slider.inputValue()), min = Number(await slider.getAttribute("min")), max = Number(await slider.getAttribute("max"));
  const y = box.y + box.height / 2;
  let x = box.x + 8 + (box.width - 16) * (value - min) / (max - min);
  const start = x;
  await page.mouse.move(x, y);
  await page.mouse.down();
  while (!until(await slider.inputValue()) && x < box.x + box.width) await page.mouse.move(++x, y);
  if (back) {
    await page.mouse.move(x + 40, y, { steps: 4 });
    await page.mouse.move(start, y, { steps: 4 });
  }
  await page.mouse.up();
}

test("a gain fader snaps a drag to unity, steps freely by key, and resets to 0 dB or its base", async ({ page }) => {
  const slider = page.getByRole("slider", { name: "Bass gain" }), readout = page.getByRole("group", { name: "Bass" }).getByRole("button");
  await drag(page, slider, { until: (value) => Number(value) > -1 });
  await expect(slider).toHaveValue("0");
  const seen = await calls(page);
  expect(seen.at(-1)).toEqual(["commit"]);
  // Nothing within 1 dB of unity but unity itself.
  const levels = seen.filter(([name]) => name === "level").map(([, db]) => db as number);
  expect(levels.at(-1)).toBe(0);
  expect(levels.filter((db) => Math.abs(db) <= 1 && db !== 0)).toEqual([]);
  await slider.press("ArrowRight");
  await expect(readout).toHaveText("+0.5 dB");
  await expect(readout).toHaveAttribute("data-edited", "");
  expect(await calls(page)).toEqual([["level", 0.5], ["commit"]]);
  await slider.click({ button: "right" });
  await expect(readout).toHaveText("0.0 dB");
  expect(await calls(page)).toEqual([["level", 0], ["commit"]]);
  await readout.press("Enter");
  await expect(readout).toHaveText("-6.0 dB");
  await expect(readout).not.toHaveAttribute("data-edited", "");
  expect(await calls(page)).toEqual([["reset"], ["commit"]]);
});

test("a gain fader commits a drag released where it began, once per gesture, and a still click not at all", async ({ page }) => {
  const slider = page.getByRole("slider", { name: "Drums gain" });
  await drag(page, slider, { back: true });
  const seen = await calls(page);
  expect(seen.at(-1)).toEqual(["drums commit"]);
  expect(seen.filter(([name]) => name === "drums commit")).toHaveLength(1);
  // Pressed and let go where the drag left the thumb, under the pointer.
  await page.mouse.down();
  await page.mouse.up();
  expect(await calls(page)).toEqual([]);
  // Not resettable: the readout is no button.
  await expect(page.getByRole("group", { name: "Drums" }).getByRole("status")).not.toHaveAttribute("role", "button");
});

test("while the engine plays, the fader shows the applied gain, or the listener's setting with the applied gain in its tooltip", async ({ page }) => {
  const slider = page.getByRole("slider", { name: "Pads gain" }), readout = page.getByRole("group", { name: "Pads" }).getByRole("button");
  await page.evaluate(() => (window.applied = { db: -Infinity, manual: false, setting: -6 }));
  await expect(slider).toHaveAttribute("aria-valuetext", "−∞ dB");
  await page.evaluate(() => (window.applied = { db: -12, manual: true, setting: 18 }));
  await expect(readout).toHaveText("+18.0 dB");
  await expect(slider).toHaveAttribute("max", "18");
  await expect(readout).toHaveAttribute("title", "Applied gain before master volume: -12.0 dB\nClick to reset to -6.0 dB");
  await page.evaluate(() => (window.applied = { db: 18, manual: true, setting: 18 }));
  await expect(readout).toHaveAttribute("title", "Click to reset to -6.0 dB");
});
