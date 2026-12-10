import { test, expect } from "@playwright/test";
import { mount } from "../../../../test/browser/component-page.js";

test("a level meter follows its peak on each frame, hot from 0.8 and clipping from 1", async ({ page }) => {
  await mount(page, new URL("./LevelMeter.page.tsx", import.meta.url));
  const fill = page.getByLabel("Bass level");
  for (const [peak, height, hot, clip] of [[0.5, "50%", false, false], [0.9, "90%", true, false], [1.4, "100%", false, true], [0, "0%", false, false]] as const) {
    await page.evaluate((peak) => (window.peak = peak), peak);
    await expect(fill).toHaveAttribute("style", `height: ${height};`);
    expect(await fill.getAttribute("data-hot")).toBe(hot ? "" : null);
    expect(await fill.getAttribute("data-clip")).toBe(clip ? "" : null);
  }
});
