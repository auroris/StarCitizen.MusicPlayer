import { test, expect } from "@playwright/test";
import { mount, calls } from "../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./SeekBar.page.tsx", import.meta.url)));

test("seek bars follow their position, preview a drag on their own, and commit only when released", async ({ page }) => {
  const first = page.getByRole("slider", { name: "First" }), second = page.getByRole("slider", { name: "Second" });
  await expect(page.getByText("0:02 / 1:00")).toBeVisible();
  await expect(page.getByText("0:03 / 1:30")).toBeVisible();
  const box = (await first.boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  // The audio moves on; the dragged bar shows its thumb, the other its audio.
  await page.evaluate(() => { window.first = { position: 4, duration: 60 }; window.second = { position: 5, duration: 90 }; });
  await expect(page.getByText("0:05 / 1:30")).toBeVisible();
  await expect(page.getByText(/^0:(29|30|31) \/ 1:00$/)).toBeVisible();
  expect(await calls(page)).toEqual([]);
  await page.mouse.up();
  const [[name, at]] = await calls(page);
  expect(name).toBe("first");
  expect(at).toBeGreaterThan(25);
  expect(at).toBeLessThan(35);
  // Released, it follows the audio again.
  await expect(page.getByText("0:04 / 1:00")).toBeVisible();
  await expect(second).toHaveValue("5");
});

test("keys on a seek bar commit each step", async ({ page }) => {
  const first = page.getByRole("slider", { name: "First" });
  await first.focus();
  await page.keyboard.press("End");
  expect(await calls(page)).toEqual([["first", 60]]);
});

test("a wrapped seek bar paints its wrapper and keeps its children beside the input", async ({ page }) => {
  const wrap = page.getByRole("slider", { name: "Second" }).locator("..");
  await expect(wrap.getByRole("img", { name: "Cue marker" })).toHaveCount(1);
  expect(await wrap.evaluate((e) => e.style.backgroundSize)).toMatch(/^3\.33\d*% 4px, 100% 4px$/);
});
