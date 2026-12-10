import { test, expect } from "./fixtures.js";
import { openPlayer, showMusicLogic, focusPage, live } from "./helpers.js";

test("click a graph box to play from setup, pause, or stop", async ({ page }) => {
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
  await expect(live(page).getByRole("button", { name: "❚❚ Pause" })).toBeVisible();
  const playing = window.getByRole("button", { name: /Playing/ }).first();
  await expect(playing).toBeVisible();
  for (const control of ["❚❚ Pause", "Stop"]) {
    await window.getByRole("button", { name: "Close Pathbuilder" }).click();
    await live(page).getByRole("button", { name: control, exact: true }).click();
    await live(page).getByRole("button", { name: "Pathbuilder", exact: true }).click();
    await playing.click();
    await expect(live(page).getByRole("button", { name: "❚❚ Pause" })).toBeVisible();
  }
});
