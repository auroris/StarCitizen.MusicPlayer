// The Library: the track list's search, the versions bar and pane, history,
// page links and the transport.
import { test, expect } from "./fixtures.js";
import {
  openPlayer, open, select, track, trackList, main, settle, shownRecordings, shownSeconds,
  expectPlaying, expectNotPlaying, playedAtLeast, focusPage,
} from "./helpers.js";

const pane = (page) => page.getByRole("complementary", { name: "Versions and shared cues" });
const heading = (page) => main(page).getByRole("heading", { level: 2 }).first();

test.beforeEach(async ({ page }) => {
  await openPlayer(page);
});

test("the track list shows every cue by name, with its count", async ({ page }) => {
  const rows = trackList(page).getByRole("radio");
  await expect(rows).toHaveCount(3);
  await expect(track(page, "Calm")).toBeVisible();
  await expect(track(page, "Combat")).toBeVisible();
  await expect(track(page, "Theme")).toBeVisible();
  await expect(trackList(page).getByText("3", { exact: true })).toBeVisible();
  // A cue with several versions says how many.
  await expect(trackList(page).getByRole("radio", { name: "Calm 2v" })).toBeVisible();
});

test("the search box filters the list as it is typed", async ({ page }) => {
  const search = trackList(page).getByRole("searchbox", { name: "Search tracks" });
  await search.fill("com");
  await expect(trackList(page).getByRole("radio")).toHaveCount(1);
  await expect(track(page, "Combat")).toBeVisible();
  await expect(trackList(page).getByText("1", { exact: true })).toBeVisible();
  await search.fill("zzz");
  await expect(trackList(page).getByRole("radio")).toHaveCount(0);
  await expect(trackList(page).getByText("No matching tracks.")).toBeVisible();
  await search.fill("");
  await expect(trackList(page).getByRole("radio")).toHaveCount(3);
});

test("the search ignores case and matches inside names", async ({ page }) => {
  await trackList(page).getByRole("searchbox", { name: "Search tracks" }).fill("AL");
  await expect(trackList(page).getByRole("radio")).toHaveCount(1);
  await expect(track(page, "Calm")).toBeVisible();
});

test("the location list offers all locations", async ({ page }) => {
  const region = trackList(page).getByRole("combobox", { name: "Location group" });
  await expect(region).toHaveValue("");
  await expect(region.getByRole("option", { name: "All locations" })).toBeAttached();
});

test("a selection shows the track's transport, versions and mixer", async ({ page }) => {
  await select(page, "Calm");
  await expect(heading(page)).toHaveText("Calm");
  await expect(main(page).getByText("0:00 / 0:08")).toBeVisible();
  await expect(main(page).getByText("0:08 · 2L · 120 BPM")).toBeVisible();
  await expect(main(page).getByRole("button", { name: "1", exact: true })).toBeVisible();
  await expect(main(page).getByRole("button", { name: "2", exact: true })).toBeVisible();
  await expect(main(page).getByRole("slider", { name: "L1 gain" })).toBeVisible();
  await expect(main(page).getByRole("slider", { name: "L2 gain" })).toBeVisible();
  await expect(main(page).getByRole("slider", { name: "Master gain" })).toBeVisible();
  expect(await shownRecordings(page)).toEqual([501, 502]);
});

test("a track of one version shows no version buttons", async ({ page }) => {
  await select(page, "Combat");
  await expect(main(page).getByText("1 version · 0:08 · 2L · 120 BPM")).toBeVisible();
  await expect(main(page).getByRole("button", { name: "Next version" })).toHaveCount(0);
});

test("the version buttons pick a version", async ({ page }) => {
  await select(page, "Calm");
  await main(page).getByRole("button", { name: "2", exact: true }).click();
  await expect.poll(() => shownRecordings(page)).toEqual([505, 506]);
  await main(page).getByRole("button", { name: "Previous version" }).click();
  await expect.poll(() => shownRecordings(page)).toEqual([501, 502]);
  await main(page).getByRole("button", { name: "Next version" }).click();
  await expect.poll(() => shownRecordings(page)).toEqual([505, 506]);
});

test("the versions pane lists the versions and picks one", async ({ page }) => {
  await select(page, "Calm");
  const open = main(page).getByRole("button", { name: /^Versions/ });
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await open.click();
  await expect(open).toHaveAttribute("aria-expanded", "true");
  await expect(pane(page).getByRole("tab", { name: "This cue 2" })).toHaveAttribute("aria-selected", "true");
  await expect(pane(page).getByText("2 versions")).toBeVisible();
  await expect(pane(page).getByRole("radio", { name: /^#1 / })).toBeChecked();
  await pane(page).getByRole("radio", { name: /^#2 / }).click();
  await expect.poll(() => shownRecordings(page)).toEqual([505, 506]);
  await expect(pane(page).getByRole("radio", { name: /^#2 / })).toBeChecked();
  await expect(pane(page).getByRole("radio", { name: /^#2 / })).toBeFocused();
});

test("Escape closes the versions pane, and so does its collapse button", async ({ page }) => {
  await select(page, "Calm");
  const open = main(page).getByRole("button", { name: /^Versions/ });
  await open.click();
  await expect(pane(page).getByRole("tab", { name: "This cue 2" })).toBeVisible();
  await focusPage(page);
  await page.keyboard.press("Escape");
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await open.click();
  await pane(page).getByRole("button", { name: "Collapse Versions panel" }).click();
  await expect(open).toHaveAttribute("aria-expanded", "false");
});

test("the versions pane stays open across tracks and follows the selection", async ({ page }) => {
  await select(page, "Calm");
  await main(page).getByRole("button", { name: /^Versions/ }).click();
  await select(page, "Combat");
  await expect(pane(page).getByRole("tab", { name: "This cue 1" })).toBeVisible();
  await expect(pane(page).getByText("1 version", { exact: true })).toBeVisible();
});

test("the history buttons go back and forward through the tracks chosen", async ({ page }) => {
  await select(page, "Calm");
  await select(page, "Combat");
  const back = main(page).getByRole("button", { name: "Previous cue in history" });
  const forward = main(page).getByRole("button", { name: "Next cue in history" });
  await expect(forward).toBeDisabled();
  await back.click();
  await expect(heading(page)).toHaveText("Calm");
  await expect(track(page, "Calm")).toBeChecked();
  await expect(forward).toBeEnabled();
  await forward.click();
  await expect(heading(page)).toHaveText("Combat");
  await expect(track(page, "Combat")).toBeChecked();
});

test("the page address names the track and version, and the browser's Back returns", async ({ page }) => {
  await select(page, "Calm");
  await expect(page).toHaveURL(/#song=path%3A3100%3ACalm&variation=3300$/);
  await main(page).getByRole("button", { name: "2", exact: true }).click();
  await expect(page).toHaveURL(/variation=3302$/);
  await select(page, "Combat");
  await expect(page).toHaveURL(/#song=path%3A3100%3ACombat&variation=3301$/);
  await page.goBack();
  await expect(heading(page)).toHaveText("Calm");
  await expect.poll(() => shownRecordings(page)).toEqual([505, 506]);
  await page.goForward();
  await expect(heading(page)).toHaveText("Combat");
});

test("an address naming a track opens on it", async ({ page }) => {
  await select(page, "Calm");
  await main(page).getByRole("button", { name: "2", exact: true }).click();
  await expect(page).toHaveURL(/variation=3302$/);
  // A new visit to the same address finds the index this one saved.
  const address = page.url();
  await page.goto("about:blank");
  await open(page, address);
  await page.locator("input[type=file][accept='.p4k']").setInputFiles((await import("./paths.js")).ARCHIVE);
  await expect(heading(page)).toHaveText("Calm", { timeout: 30_000 });
  await expect.poll(() => shownRecordings(page)).toEqual([505, 506]);
});

test("Play, Pause and Stop drive the transport", async ({ page }) => {
  await select(page, "Calm");
  await main(page).getByRole("button", { name: "▶ Play" }).click();
  await expectPlaying(page);
  await playedAtLeast(page, 1);
  await main(page).getByRole("button", { name: /Pause$/ }).click();
  await expectNotPlaying(page);
  const at = await shownSeconds(page);
  expect(at).toBeGreaterThanOrEqual(1);
  await main(page).getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => shownSeconds(page)).toBe(0);
  await expectNotPlaying(page);
});

// The page as a hidden tab has it: document.hidden, and no animation frames.
async function setHidden(page, hidden) {
  await page.evaluate((hidden) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
    window.shownFrames ??= window.requestAnimationFrame;
    window.requestAnimationFrame = hidden ? () => 0 : window.shownFrames;
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

test("music keeps playing while the page is hidden", async ({ page }) => {
  await select(page, "Calm");
  await main(page).getByRole("button", { name: "▶ Play" }).click();
  await expectPlaying(page);
  // Hidden past the first piece of audio decoded (five seconds): only an
  // engine fed while hidden is still sounding when the page is shown again.
  await setHidden(page, true);
  await page.waitForTimeout(6000);
  await setHidden(page, false);
  await expectPlaying(page);
  await playedAtLeast(page, 6);
  const meter = main(page).getByLabel("Master level left");
  await expect.poll(async () => (await meter.boundingBox())?.height ?? 0, { timeout: 1500 }).toBeGreaterThan(0);
});

test("the seek bar moves the position, playing or not", async ({ page }) => {
  await select(page, "Calm");
  const seek = main(page).getByRole("slider", { name: "Seek" });
  const box = await seek.boundingBox();
  // The middle of the 8 s track: where a click lands on the rail differs a
  // little by browser (Firefox's thumb puts it just short of 4 s).
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => shownSeconds(page)).toBeGreaterThanOrEqual(3);
  const middle = await shownSeconds(page);
  expect(middle).toBeLessThanOrEqual(4);
  await expectNotPlaying(page);
  await focusPage(page);
  await page.keyboard.press("Space");
  await expectPlaying(page);
  expect(await shownSeconds(page)).toBeGreaterThanOrEqual(middle);
  await page.mouse.click(box.x + box.width / 4, box.y + box.height / 2);
  await expectPlaying(page);
  await expect.poll(() => shownSeconds(page)).toBeLessThan(middle);
  // A focused seek bar keeps its arrows: the track and version stay.
  await seek.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect(track(page, "Calm")).toBeChecked();
  expect(await shownRecordings(page)).toEqual([501, 502]);
});

test("a track that ends stops, and plays again from its start", async ({ page }) => {
  test.slow();
  await select(page, "Combat");
  await focusPage(page);
  await page.keyboard.press("Enter");
  await expectPlaying(page);
  // Combat plays its playlist once: its segment, then Calm's first.
  await expect(main(page).getByRole("button", { name: "▶ Play" })).toBeVisible({ timeout: 40_000 });
  await settle(page);
  await page.keyboard.press("Space");
  await expectPlaying(page);
  await expect.poll(() => shownSeconds(page)).toBeLessThan(3);
});
