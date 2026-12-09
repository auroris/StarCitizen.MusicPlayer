// The Library's player conventions (docs/preact-refactor-plan.md section 2):
// selecting does not play, Enter or a double-click plays from the start,
// Space is play/pause anywhere, Up/Down step tracks and Left/Right versions,
// a focused control keeps its own keys, and switching tracks while playing
// plays the new one from 0:00.
import { test, expect } from "./fixtures.js";
import {
  openPlayer, select, track, selectedTrack, expectPlaying, expectNotPlaying, playedAtLeast,
  shownSeconds, shownRecordings, focusPage, main, trackList,
} from "./helpers.js";

test.beforeEach(async ({ page }) => {
  await openPlayer(page);
});

test("selecting a track does not play it", async ({ page }) => {
  await select(page, "Calm");
  await page.waitForTimeout(500);
  await expectNotPlaying(page);
  await select(page, "Combat");
  await expectNotPlaying(page);
});

test("Enter plays the selected track from its start", async ({ page }) => {
  await select(page, "Calm");
  await focusPage(page);
  await page.keyboard.press("Enter");
  await expectPlaying(page);
  await playedAtLeast(page, 1);
  await page.keyboard.press("Enter");
  await expectPlaying(page);
  await expect.poll(() => shownSeconds(page)).toBeLessThan(1);
});

test("a double-click on a track plays it from its start", async ({ page }) => {
  await track(page, "Calm").dblclick();
  await expectPlaying(page);
  await expect(track(page, "Calm")).toBeChecked();
});

test("Space plays and pauses wherever the focus is not a control", async ({ page }) => {
  await select(page, "Calm");
  await focusPage(page);
  await page.keyboard.press("Space");
  await expectPlaying(page);
  await playedAtLeast(page, 1);
  await page.keyboard.press("Space");
  await expectNotPlaying(page);
  const at = await shownSeconds(page);
  expect(at).toBeGreaterThanOrEqual(1);
  // Resumes where it paused.
  await page.keyboard.press("Space");
  await expectPlaying(page);
  expect(await shownSeconds(page)).toBeGreaterThanOrEqual(at);
});

test("Space on a focused track row plays and pauses", async ({ page }) => {
  await select(page, "Calm");
  await expect(track(page, "Calm")).toBeFocused();
  await page.keyboard.press("Space");
  await expectPlaying(page);
  await page.keyboard.press("Space");
  await expectNotPlaying(page);
});

test("Up and Down step through the track list without wrapping", async ({ page }) => {
  await select(page, "Combat");
  await focusPage(page);
  await page.keyboard.press("ArrowUp");
  await expect(track(page, "Calm")).toBeChecked();
  await page.keyboard.press("ArrowUp");
  await expect(track(page, "Calm")).toBeChecked();
  await page.keyboard.press("ArrowDown");
  await expect(track(page, "Combat")).toBeChecked();
  await page.keyboard.press("ArrowDown");
  await expect(track(page, "Theme")).toBeChecked();
  await page.keyboard.press("ArrowDown");
  await expect(track(page, "Theme")).toBeChecked();
  await expectNotPlaying(page);
});

test("Up and Down from a focused track row move the focus with the selection", async ({ page }) => {
  await select(page, "Calm");
  await page.keyboard.press("ArrowDown");
  await expect(track(page, "Combat")).toBeChecked();
  await expect(track(page, "Combat")).toBeFocused();
});

test("Left and Right step through the track's versions", async ({ page }) => {
  await select(page, "Calm");
  await focusPage(page);
  expect(await shownRecordings(page)).toEqual([501, 502]);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => shownRecordings(page)).toEqual([505, 506]);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => shownRecordings(page)).toEqual([501, 502]);
  // The track stays selected, and nothing starts.
  await expect(track(page, "Calm")).toBeChecked();
  await expectNotPlaying(page);
});

test("Left and Right on a focused track row step versions, not the focus", async ({ page }) => {
  await select(page, "Calm");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => shownRecordings(page)).toEqual([505, 506]);
  await expect(track(page, "Calm")).toBeChecked();
});

test("a focused slider keeps the arrow keys", async ({ page }) => {
  await select(page, "Calm");
  const gain = main(page).getByRole("slider", { name: "L1 gain" });
  await gain.focus();
  const before = await gain.getAttribute("aria-valuenow") ?? await gain.inputValue();
  await page.keyboard.press("ArrowDown");
  await expect(track(page, "Calm")).toBeChecked();
  await expect.poll(async () => await gain.getAttribute("aria-valuenow") ?? await gain.inputValue()).not.toBe(before);
  await page.keyboard.press("ArrowLeft");
  expect(await shownRecordings(page)).toEqual([501, 502]);
});

test("a focused button keeps Enter and Space", async ({ page }) => {
  await select(page, "Calm");
  const mute = () => main(page).getByRole("button", { name: "L1 Mute" });
  await mute().focus();
  await page.keyboard.press("Space");
  await expect(mute()).toHaveAttribute("aria-pressed", "true");
  await expectNotPlaying(page);
  await mute().focus();
  await page.keyboard.press("Enter");
  await expect(mute()).toHaveAttribute("aria-pressed", "false");
  await expectNotPlaying(page);
});

// Found writing these tests, fixed in phase 5: the first change to a
// selection's mix drew the panel anew and the focus fell to the page.
test("the focus stays on a mixer button through the first change of the mix", async ({ page }) => {
  await select(page, "Calm");
  const mute = () => main(page).getByRole("button", { name: "L1 Mute" });
  await mute().focus();
  await page.keyboard.press("Space");
  await expect(mute()).toHaveAttribute("aria-pressed", "true");
  await expect(mute()).toBeFocused({ timeout: 2000 });
});

test("the focus stays on a mixer button through later changes of the mix", async ({ page }) => {
  await select(page, "Calm");
  const solo = () => main(page).getByRole("button", { name: "L2 Solo" });
  await main(page).getByRole("button", { name: "L1 Mute" }).click();
  await solo().focus();
  await page.keyboard.press("Space");
  await expect(solo()).toHaveAttribute("aria-pressed", "true");
  await expect(solo()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(solo()).toHaveAttribute("aria-pressed", "false");
  await expect(solo()).toBeFocused();
});

test("typing in the search box keeps Space and the arrows", async ({ page }) => {
  await select(page, "Calm");
  const search = trackList(page).getByRole("searchbox", { name: "Search tracks" });
  await search.fill("c");
  await search.press("Space");
  await expect(search).toHaveValue("c ");
  await expectNotPlaying(page);
  await search.press("ArrowLeft");
  expect(await shownRecordings(page)).toEqual([501, 502]);
  // Ctrl+B is not typing: it folds the list away.
  await search.press("Control+b");
  await expect.poll(async () => (await trackList(page).boundingBox())?.width ?? 0).toBe(0);
});

test("switching tracks while playing plays the new one from 0:00", async ({ page }) => {
  await select(page, "Calm");
  await focusPage(page);
  await page.keyboard.press("Enter");
  await expectPlaying(page);
  await playedAtLeast(page, 2);
  await page.keyboard.press("ArrowDown");
  await expect(track(page, "Combat")).toBeChecked();
  await expectPlaying(page);
  await expect.poll(() => shownSeconds(page)).toBeLessThan(2);
  // A click does the same.
  await playedAtLeast(page, 1);
  await track(page, "Calm").click();
  await expectPlaying(page);
  await expect.poll(() => shownSeconds(page)).toBeLessThan(1);
});

test("switching versions while playing keeps playing", async ({ page }) => {
  await select(page, "Calm");
  await focusPage(page);
  await page.keyboard.press("Enter");
  await expectPlaying(page);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => shownRecordings(page)).toEqual([505, 506]);
  await expectPlaying(page);
});

test("Ctrl+B collapses and restores the track list", async ({ page }) => {
  await select(page, "Calm");
  await focusPage(page);
  const width = async () => (await trackList(page).boundingBox())?.width ?? 0;
  await page.keyboard.press("Control+b");
  await expect.poll(width).toBe(0);
  await expect(main(page).getByRole("button", { name: "▸ Tracks" })).toBeVisible();
  await page.keyboard.press("Control+b");
  await expect.poll(width).toBeGreaterThan(100);
  await expect(selectedTrack(page)).toBeVisible();
});

test("the Tracks button brings a collapsed track list back", async ({ page }) => {
  await trackList(page).getByRole("button", { name: "Collapse track list" }).click();
  await expect.poll(async () => (await trackList(page).boundingBox())?.width ?? 0).toBe(0);
  await main(page).getByRole("button", { name: "▸ Tracks" }).click();
  await expect.poll(async () => (await trackList(page).boundingBox())?.width ?? 0).toBeGreaterThan(100);
});

test("the track list's edge resizes it with the arrow keys, and the width is kept", async ({ page }) => {
  const edge = page.getByRole("separator", { name: "Track list width" });
  const width = async () => Math.round((await trackList(page).boundingBox())?.width ?? 0);
  const before = await width();
  await edge.focus();
  await edge.press("ArrowRight");
  await expect.poll(width).toBe(before + 16);
  await expect(edge).toHaveAttribute("aria-valuenow", String(before + 16));
  await page.reload();
  await expect.poll(width).toBe(before + 16);
});
