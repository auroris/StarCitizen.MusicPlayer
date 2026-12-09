import { test, expect } from "@playwright/test";
import { mount, calls } from "../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./ParameterSlider.page.tsx", import.meta.url)));

test("a parameter slider keeps its range under a drag, makes one gesture of it, and follows the music again after", async ({ page }) => {
  const slider = page.getByRole("slider", { name: "Game level" });
  await expect(slider).toHaveValue("0.2");
  await expect(page.locator("output")).toHaveText("0.2");
  const box = (await slider.boundingBox())!, y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, y, { steps: 3 });
  // Crossing a threshold widens the range the music reports.
  await page.evaluate(() => (window.rail = { min: 0, max: 2, initial: 0.5, value: 0.8, actual: 0.4 }));
  await expect(slider).toHaveAttribute("data-drag", "yes");
  // The rail paints where the music is, on the range held.
  await page.waitForFunction(() => document.querySelector("input")!.style.backgroundSize === "40% 3px, 100% 3px");
  await expect(slider).toHaveAttribute("max", "1");
  await page.mouse.move(box.x + box.width * 0.9, y, { steps: 2 });
  await page.mouse.up();
  const moves = await calls(page);
  expect(moves.length).toBeGreaterThan(1);
  expect(await page.evaluate(() => new Set(window.gestures).size)).toBe(1);
  await expect(slider).toHaveAttribute("max", "2");
  await expect(slider).not.toHaveAttribute("data-drag", "yes");
  await page.evaluate(() => (window.rail = { min: 0, max: 0.5, initial: 0.5, value: 0.4 }));
  await expect(slider).toHaveAttribute("max", "0.5");
  await expect(slider).toHaveValue("0.4");
});

test("a rail that moves under a drag gives no more values until the drag ends", async ({ page }) => {
  const slider = page.getByRole("slider", { name: "Game level" });
  const box = (await slider.boundingBox())!, y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, y, { steps: 2 });
  await calls(page);
  await page.evaluate(() => (document.querySelector<HTMLElement>(".params")!.style.paddingLeft = "40px"));
  await page.mouse.move(box.x + box.width * 0.9, y, { steps: 3 });
  expect(await calls(page)).toEqual([]);
  await page.mouse.up();
});

test("a double-click returns a parameter to its initial value", async ({ page }) => {
  const slider = page.getByRole("slider", { name: "Game level" });
  await slider.dblclick();
  expect((await calls(page)).at(-1)).toEqual(["change", null]);
  await expect(page.locator("output")).toHaveText("0.5");
});
