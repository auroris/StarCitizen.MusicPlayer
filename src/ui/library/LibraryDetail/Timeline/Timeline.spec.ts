import { test, expect } from "@playwright/test";
import { mount, calls } from "../../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./Timeline.page.tsx", import.meta.url)));

test("a layer's clips of the take playing are placed along the segment, with the playhead", async ({ page }) => {
  const clips = page.getByTitle(/^Clip /);
  await expect(clips).toHaveCount(1);
  await expect(clips).toHaveAttribute("style", /left: 25%; width: 50%/);
  await expect(clips).toHaveAttribute("title", "Clip 42 · 2.00s (4.00s)");
  await expect(page.getByRole("img", { name: "Playhead" })).toHaveAttribute("style", /left: 50%/);
  await page.evaluate(() => { window.at = 6; window.frameClock.wake(); });
  await expect(page.getByRole("img", { name: "Playhead" })).toHaveAttribute("style", /left: 75%/);
});

test("a click on a lane seeks there; a recording can be auditioned, looped and exported", async ({ page }) => {
  const lane = page.getByTitle("Click to seek");
  const box = (await lane.boundingBox())!;
  await lane.click({ position: { x: box.width / 4, y: box.height / 2 } });
  await page.getByRole("button", { name: "Audition 42" }).click();
  await page.getByRole("button", { name: "Loop 42" }).click();
  await page.getByRole("button", { name: "Download 42" }).click();
  const [seek, ...rest] = await calls(page);
  expect(seek[0]).toBe("seek");
  expect(seek[1] as number).toBeCloseTo(2, 1);
  expect(rest).toEqual([["listen", "audio/42.wav"], ["loop", 42], ["export", { sourceID: 42, path: "audio/42.wav", loops: true, channels: 6 }]]);
});

test("the toggle folds the timeline away and opens it again", async ({ page }) => {
  const toggle = page.getByRole("button", { name: /Timeline & Clips \(1 layers\)/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTitle("Click to seek")).toHaveCount(0);
  await toggle.click();
  await expect(page.getByTitle("Click to seek")).toHaveCount(1);
});
