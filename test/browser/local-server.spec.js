// The local catalog server (npm start): the same player, its catalog
// exported to files, its recordings decoded in the page. The flows here check
// the host works; the behaviour itself is covered on the web player.
import { test, expect } from "./fixtures.js";
import { LOCAL_PORT } from "../../playwright.config.js";
import {
  select, track, trackList, main, expectPlaying, playedAtLeast, focusPage, shownRecordings,
  showMusicLogic, live, liveTitle,
} from "./helpers.js";

test.use({ baseURL: `http://127.0.0.1:${LOCAL_PORT}` });

test.beforeEach(async ({ page }) => {
  await page.goto("/", { waitUntil: "commit" });
  await expect(trackList(page).getByRole("radio").first()).toBeVisible({ timeout: 30_000 });
});

test("the local server lists the catalog's tracks", async ({ page }) => {
  await expect(trackList(page).getByRole("radio")).toHaveCount(3);
  await expect(track(page, "Calm")).toBeVisible();
});

test("the local server plays a track", async ({ page }) => {
  await select(page, "Calm");
  expect(await shownRecordings(page)).toEqual([501, 502]);
  await focusPage(page);
  await page.keyboard.press("Enter");
  await expectPlaying(page);
  await playedAtLeast(page, 1);
});

test("the local server runs Music Logic", async ({ page }) => {
  await showMusicLogic(page);
  await live(page).getByRole("button", { name: "Begin" }).click();
  await expect(liveTitle(page)).toHaveText("Calm · Part 1 of 2");
  await expect(live(page).getByRole("button", { name: "❚❚ Pause" })).toBeVisible();
});
