// Music Logic: playing the music as the game would. Begin, the transport and
// its keys, the log and its options, game inputs, Where next, undo and redo,
// removing a line, saving and loading a log, and the way to and from the
// Library.
import { test, expect } from "@playwright/test";
import {
  openPlayer, select, main, settle, focusPage, track, live, liveLog, liveTitle, showMusicLogic,
  showLibrary, liveSeconds, expectPlaying,
} from "./helpers.js";

const button = (page, name) => live(page).getByRole("button", { name, exact: true });
const pause = (page) => live(page).getByRole("button", { name: "❚❚ Pause" });
const play = (page) => live(page).getByRole("button", { name: "▶ Play" });
const entries = (page) => liveLog(page).getByRole("listitem");

async function begin(page) {
  await showMusicLogic(page);
  await live(page).getByRole("button", { name: "Begin" }).click();
  await expect(pause(page)).toBeVisible();
  await expect(liveTitle(page)).toHaveText("Calm · Part 1 of 2");
}

test.beforeEach(async ({ page }) => {
  await openPlayer(page);
});

test("Music Logic waits for Begin, showing the game inputs", async ({ page }) => {
  await showMusicLogic(page);
  await expect(liveTitle(page)).toHaveText("Music Logic");
  const inputs = live(page).getByRole("region", { name: "Game Inputs" });
  await expect(inputs.getByRole("combobox", { name: "Situation" })).toHaveValue(/./);
  await expect(inputs.getByRole("combobox", { name: "Situation" }).getByRole("option", { name: "Calm" })).toBeAttached();
  await expect(inputs.getByRole("slider", { name: "Intensity" })).toBeVisible();
  for (const name of ["↶ Undo", "↷ Redo", "Reset", "Save Log", "↓ Export mix", "Stop"])
    await expect(button(page, name)).toBeDisabled();
  await expect(button(page, "Load Log")).toBeEnabled();
});

test("Begin plays the music the game state picks, and logs it", async ({ page }) => {
  await begin(page);
  await expect(entries(page)).toHaveCount(1);
  await expect(liveLog(page).getByRole("heading", { level: 3, name: "Calm · Part 1 of 2" })).toBeVisible();
  await expect(live(page).getByText("Now playing: Calm · Part 1 of 2")).toBeVisible();
  await expect(liveLog(page).getByRole("button", { name: "Continue · Part 2 of 2" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => liveSeconds(page)).toBeGreaterThanOrEqual(1);
});

test("Space pauses and resumes Music Logic, and Stop stops it", async ({ page }) => {
  await begin(page);
  await focusPage(page);
  await page.keyboard.press("Space");
  await expect(play(page)).toBeVisible();
  const at = await liveSeconds(page);
  await page.waitForTimeout(1200);
  expect(await liveSeconds(page)).toBe(at);
  await page.keyboard.press("Space");
  await expect(pause(page)).toBeVisible();
  await button(page, "Stop").click();
  await expect(play(page)).toBeVisible();
});

test("the Pause and Play buttons drive Music Logic", async ({ page }) => {
  await begin(page);
  await pause(page).click();
  await expect(play(page)).toBeVisible();
  await play(page).click();
  await expect(pause(page)).toBeVisible();
});

test("the music continues into the playlist's next part", async ({ page }) => {
  test.slow();
  await begin(page);
  await expect(liveTitle(page)).toHaveText("Calm · Part 2 of 2", { timeout: 15_000 });
  await expect(entries(page)).toHaveCount(2);
});

test("the top bar's seek bar moves through the session", async ({ page }) => {
  await begin(page);
  await pause(page).click();
  const seek = live(page).getByRole("slider", { name: "Seek", exact: true });
  const box = await seek.boundingBox();
  await page.mouse.click(box.x + box.width * 0.75, box.y + box.height / 2);
  await expect.poll(() => liveSeconds(page)).toBeGreaterThanOrEqual(5);
});

test("a game input changes the music, and undo and redo take it back and again", async ({ page }) => {
  await begin(page);
  const situation = live(page).getByRole("combobox", { name: "Situation" });
  await situation.selectOption({ label: "Combat" });
  await expect(liveTitle(page)).toHaveText(/^Combat/, { timeout: 10_000 });
  await expect(button(page, "↶ Undo")).toBeEnabled();
  await button(page, "↶ Undo").click();
  await expect(situation).toHaveValue(await situation.getByRole("option", { name: "Calm" }).getAttribute("value"));
  await expect(liveTitle(page)).toHaveText(/^Calm/);
  await expect(button(page, "↷ Redo")).toBeEnabled();
  await button(page, "↷ Redo").click();
  await expect(liveTitle(page)).toHaveText(/^Combat/, { timeout: 10_000 });
});

test("Ctrl+Z and Ctrl+Y undo and redo", async ({ page }) => {
  await begin(page);
  await live(page).getByRole("combobox", { name: "Situation" }).selectOption({ label: "Combat" });
  await expect(liveTitle(page)).toHaveText(/^Combat/, { timeout: 10_000 });
  await focusPage(page);
  await page.keyboard.press("Control+z");
  await expect(liveTitle(page)).toHaveText(/^Calm/);
  await page.keyboard.press("Control+y");
  await expect(liveTitle(page)).toHaveText(/^Combat/, { timeout: 10_000 });
});

test("Where next lists the ways on and picks one at the next bar", async ({ page }) => {
  await begin(page);
  await liveLog(page).getByRole("button", { name: /^Where next/ }).click();
  const ways = page.getByRole("dialog", { name: "Where next" });
  await expect(ways).toBeVisible();
  await expect(ways.getByText("from #1 · Calm · Part 1 of 2")).toBeVisible();
  const combat = ways.getByRole("list", { name: "Fits where the music is" }).getByRole("button", { name: /^Combat / });
  await expect(combat).toBeVisible();
  await combat.click();
  await expect(liveTitle(page)).toHaveText(/^Combat/, { timeout: 10_000 });
  await expect(live(page).getByRole("combobox", { name: "Situation" })).toHaveValue(
    await live(page).getByRole("option", { name: "Combat" }).getAttribute("value"));
});

test("W opens and closes Where next, and its Close button closes it", async ({ page }) => {
  await begin(page);
  await focusPage(page);
  const ways = page.getByRole("dialog", { name: "Where next" });
  await page.keyboard.press("w");
  await expect(ways).toBeVisible();
  await page.keyboard.press("w");
  await expect(ways).toBeHidden();
  await page.keyboard.press("w");
  await ways.getByRole("button", { name: "Close" }).click();
  await expect(ways).toBeHidden();
});

test("a number key picks the playing piece's option", async ({ page }) => {
  await begin(page);
  await focusPage(page);
  await page.keyboard.press("1");
  await expect(liveLog(page).getByRole("button", { name: "Continue · Part 2 of 2" })).toHaveAttribute("aria-pressed", "true");
});

test("Space in Music Logic does not reach the Library's player", async ({ page }) => {
  await select(page, "Combat");
  await begin(page);
  await focusPage(page);
  await page.keyboard.press("Space");
  await expect(play(page)).toBeVisible();
  await showLibrary(page);
  await expect(main(page).getByRole("button", { name: "▶ Play" })).toBeVisible();
});

test("a log line can be removed, with a second click to confirm", async ({ page }) => {
  await begin(page);
  await live(page).getByRole("combobox", { name: "Situation" }).selectOption({ label: "Combat" });
  await expect(liveTitle(page)).toHaveText(/^Combat/, { timeout: 10_000 });
  const remove = live(page).getByRole("button", { name: /^Remove / }).first();
  await expect(remove).toBeVisible();
  await remove.click();
  const confirm = live(page).getByRole("button", { name: /^Confirm: Remove / }).first();
  await expect(confirm).toBeVisible();
  await confirm.click();
  await expect(liveTitle(page)).toHaveText(/^Calm/, { timeout: 10_000 });
});

test("a saved log loads back", async ({ page }, testInfo) => {
  await begin(page);
  await live(page).getByRole("combobox", { name: "Situation" }).selectOption({ label: "Combat" });
  await expect(liveTitle(page)).toHaveText(/^Combat/, { timeout: 10_000 });
  const saving = page.waitForEvent("download");
  await button(page, "Save Log").click();
  const saved = await saving;
  const file = testInfo.outputPath(saved.suggestedFilename());
  await saved.saveAs(file);
  expect(saved.suggestedFilename()).toMatch(/\.json$/);
  await button(page, "Reset").click();
  await expect(button(page, "Save Log")).toBeDisabled();
  const choosing = page.waitForEvent("filechooser");
  await button(page, "Load Log").click();
  await (await choosing).setFiles(file);
  await expect(entries(page)).not.toHaveCount(0);
  await expect(liveLog(page).getByRole("heading", { level: 3, name: /^Calm/ })).toBeVisible();
  await expect(liveLog(page).getByRole("heading", { level: 3, name: /^Combat/ })).toBeVisible();
});

test("Reset clears the session back to Begin", async ({ page }) => {
  await begin(page);
  await button(page, "Reset").click();
  await expect(live(page).getByRole("button", { name: "Begin" })).toBeVisible();
  await expect(entries(page)).toHaveCount(0);
});

test("Play in Music Logic hands the Library's track over", async ({ page }) => {
  await select(page, "Calm");
  await main(page).getByRole("button", { name: "Play in Music Logic" }).click();
  await expect(page.getByRole("radio", { name: "Music Logic" })).toBeChecked();
  await expect(pause(page)).toBeVisible();
  await expect(liveTitle(page)).toHaveText(/^Calm/);
});

test("Open in Library shows the logged piece in the Library", async ({ page }) => {
  await begin(page);
  await pause(page).click();
  await liveLog(page).getByRole("button", { name: "Open in Library" }).first().click();
  await expect(page.getByRole("radio", { name: "Library" })).toBeChecked();
  await expect(track(page, "Calm")).toBeChecked();
  await expect(main(page).getByRole("heading", { level: 2, name: "Calm" })).toBeVisible();
});

test("the Library's keys do nothing while Music Logic is shown", async ({ page }) => {
  await select(page, "Calm");
  await showMusicLogic(page);
  await focusPage(page);
  await page.keyboard.press("ArrowDown");
  await showLibrary(page);
  await expect(track(page, "Calm")).toBeChecked();
});

test("leaving Music Logic pauses it where it was", async ({ page }) => {
  await begin(page);
  await expect.poll(() => liveSeconds(page)).toBeGreaterThanOrEqual(1);
  await showLibrary(page);
  await showMusicLogic(page);
  await expect(play(page)).toBeVisible();
  expect(await liveSeconds(page)).toBeGreaterThanOrEqual(1);
  await expect(liveTitle(page)).toHaveText("Calm · Part 1 of 2");
});

test("showing Music Logic stops the Library's playback", async ({ page }) => {
  await select(page, "Calm");
  await focusPage(page);
  await page.keyboard.press("Enter");
  await expectPlaying(page);
  await showMusicLogic(page);
  await showLibrary(page);
  await expect(main(page).getByRole("button", { name: "▶ Play" })).toBeVisible();
});
