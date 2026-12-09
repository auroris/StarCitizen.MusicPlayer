// What the browser flows share: opening the web player on the made-up archive
// (fixture/archive.js), and finding its parts as a person would, by role,
// label and text. Flows never reach for an id or a class name, so that a
// change of markup leaves them standing (docs/preact-refactor-plan.md 8.3).
import { expect } from "@playwright/test";
import { ARCHIVE } from "./paths.js";

// The web player, opened on the made-up archive, with its catalog loaded and
// the Library shown.
export async function openPlayer(page) {
  await open(page, "/");
  // The picker's own input: the one way to hand a page a file.
  await page.locator("input[type=file][accept='.p4k']").setInputFiles(ARCHIVE);
  await expect(page.getByRole("radio", { name: "Library" })).toBeChecked({ timeout: 30_000 });
  await expect(trackList(page).getByRole("radio").first()).toBeVisible();
}

// Goes to `address`. Firefox under Playwright can report a page's load as
// interrupted by a second navigation to the same address (seen in CI, not
// from anything the page does), and the page it leaves then never loads; so
// the navigation is made again, up to three times in all.
export async function open(page, address) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await page.goto(address, { waitUntil: "commit" });
    } catch (error) {
      if (attempt === 3 || !/interrupted by another navigation/.test(error.message)) throw error;
    }
  }
}

export const trackList = (page) => page.getByRole("complementary", { name: "Track list" });
// A track's row, by the name it shows (its badges aside).
export const track = (page, name) => trackList(page).getByRole("radio", { name: new RegExp("^" + name + "(?: |$)") });
export const selectedTrack = (page) => trackList(page).getByRole("radio", { checked: true });
export const main = (page) => page.getByRole("main");
export const playButton = (page) => main(page).getByRole("button", { name: /Play$/ });
export const pauseButton = (page) => main(page).getByRole("button", { name: /Pause$/ });
// The Library transport's "0:03 / 0:08".
export const timeReadout = (page) => main(page).getByText(/^\d+:\d\d \/ \d+:\d\d$/).first();

// Seconds the transport shows as played.
export async function shownSeconds(page) {
  const [m, s] = (await timeReadout(page).textContent()).split(" / ")[0].split(":").map(Number);
  return m * 60 + s;
}

// Waits until the page has stopped changing for `quiet` ms: a selection's
// recordings report their lengths a moment after it is shown, and the panel
// is drawn again then. Playheads and meters move while music plays, so this
// is for a page that is not playing.
export async function settle(page, quiet = 250) {
  await page.evaluate((quiet) => new Promise((done) => {
    let timer = setTimeout(finish, quiet);
    const watch = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(finish, quiet);
    });
    function finish() {
      watch.disconnect();
      done();
    }
    watch.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  }), quiet);
}

// Selects a track with a click on its row, as a person does, and waits for
// its panel to settle.
export async function select(page, name) {
  await track(page, name).click();
  await expect(track(page, name)).toBeChecked();
  await expect(main(page).getByRole("heading", { level: 2, name })).toBeVisible();
  await settle(page);
}

export async function expectPlaying(page) {
  await expect(pauseButton(page)).toBeVisible();
}
export async function expectNotPlaying(page) {
  await expect(playButton(page)).toBeVisible();
}

// Waits until the transport has played at least `seconds`.
export async function playedAtLeast(page, seconds) {
  await expect.poll(() => shownSeconds(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(seconds);
}

// The recordings the mixer's timeline shows, by id ("Audition 501").
export async function shownRecordings(page) {
  const names = await main(page).getByRole("button", { name: /^Audition \d+$/ }).evaluateAll((buttons) =>
    buttons.map((b) => b.getAttribute("aria-label")));
  return names.map((name) => Number(name.slice(9)));
}

// Takes the focus off every control, so that keys go to the page.
export async function focusPage(page) {
  await page.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur());
}

// ── Music Logic ──────────────────────────────────────────────────────────
export const live = (page) => page.getByRole("region", { name: "Music Logic" });
export const liveLog = (page) => live(page).getByRole("list", { name: "Log" });
// The piece Music Logic is on, as its top bar names it.
export const liveTitle = (page) => live(page).getByRole("heading", { level: 2 }).first();
export async function showMusicLogic(page) {
  await page.getByRole("radio", { name: "Music Logic" }).click();
  await expect(page.getByRole("radio", { name: "Music Logic" })).toBeChecked();
  await expect(live(page)).toBeVisible();
}
export async function showLibrary(page) {
  await page.getByRole("radio", { name: "Library" }).click();
  await expect(page.getByRole("radio", { name: "Library" })).toBeChecked();
}
// Seconds Music Logic's top bar shows as played.
export async function liveSeconds(page) {
  const text = await live(page).getByText(/^\d+:\d\d \/ \d+:\d\d$/).first().textContent();
  const [m, s] = text.split(" / ")[0].split(":").map(Number);
  return m * 60 + s;
}
