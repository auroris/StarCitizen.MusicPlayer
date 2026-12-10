import { test, expect } from "./fixtures.js";
import { openPlayer, showMusicLogic, focusPage, live } from "./helpers.js";

test("plan a playlist route from setup and begin at its first piece", async ({ page }) => {
  await openPlayer(page);
  await showMusicLogic(page);
  await focusPage(page);
  await page.keyboard.press("p");
  const window = page.getByRole("region", { name: "Pathbuilder" });
  await expect(window.getByRole("heading", { name: "Likely starting points" })).toBeVisible();
  await window
    .getByRole("button", { name: /Combat.*Part 1/i })
    .first()
    .click();
  const dest = window.getByRole("button", { name: /^Combat · Part 1 of 2(, On route.*)?$/i }).first();
  await dest.click();
  await expect(dest).toHaveAttribute("aria-pressed", "true");
  await window.getByRole("button", { name: "Zoom in" }).click();
  await window.getByRole("button", { name: "Fit", exact: true }).click();
  await dest.focus();
  await page.keyboard.press("Escape");
  await expect(dest).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(window).toHaveCount(0);
  await live(page).getByRole("button", { name: "Pathbuilder" }).click();
  await window
    .getByRole("button", { name: /Combat.*Part 1/i })
    .first()
    .click();
  await window.getByRole("button", { name: "Begin here" }).click();
  await expect(live(page).getByRole("button", { name: "❚❚ Pause" })).toBeVisible();
});
