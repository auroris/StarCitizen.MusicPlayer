import { test, expect } from "@playwright/test";
import { mount } from "../../../../test/browser/component-page.js";

test("a level meter follows its peak on each frame, hot from 0.8 and clipping from 1", async ({ page }) => {
  await mount(page, new URL("./LevelMeter.page.tsx", import.meta.url));
  const fill = page.getByLabel("Bass level");
  for (const [peak, height, cls] of [[0.5, "50%", /^meter-fill$/], [0.9, "90%", /\bhot\b/], [1.4, "100%", /\bclip\b/], [0, "0%", /^meter-fill$/]] as const) {
    await page.evaluate((peak) => (window.peak = peak), peak);
    await expect(fill).toHaveAttribute("style", `height: ${height};`);
    await expect(fill).toHaveClass(cls);
  }
});
