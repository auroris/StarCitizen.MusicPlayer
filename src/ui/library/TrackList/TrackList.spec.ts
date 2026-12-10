import { test, expect } from "@playwright/test";
import { mount } from "../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./TrackList.page.tsx", import.meta.url)));
const list = (page: import("@playwright/test").Page) => page.getByRole("complementary", { name: "Track list" });

test("the comparison names its index; Added only narrows the list, and ending the comparison ends it", async ({ page }) => {
  await expect(list(page).getByText("Compared with LIVE / 1")).toBeVisible();
  await expect(list(page).getByRole("status", { name: "Track count" })).toHaveText("3,000");
  await list(page).getByRole("checkbox", { name: "Added only" }).check();
  await expect(list(page).getByRole("radio")).toHaveCount(2);
  await expect(list(page).getByRole("radio", { name: /Track 9/ })).toBeVisible();
  await expect(list(page).getByText("+2 rec")).toHaveAttribute("title", "New recordings: 1, 2");
  await page.evaluate(() => window.state.browse.compare(null));
  await expect(list(page).getByText(/Compared with/)).toHaveCount(0);
  await expect(list(page).getByRole("status", { name: "Track count" })).toHaveText("3,000");
});

test("searching narrows the list; no match says so", async ({ page }) => {
  const search = list(page).getByRole("searchbox", { name: "Search tracks" });
  await search.fill("track_1234");
  await expect(list(page).getByRole("radio")).toHaveCount(1);
  await search.fill("nothing like it");
  await expect(list(page).getByText("No matching tracks.")).toBeVisible();
  await expect(list(page).getByRole("status", { name: "Track count" })).toHaveText("0");
});

test("a click picks a track and a double-click plays it; the collapse button asks to fold the list", async ({ page }) => {
  await list(page).getByRole("combobox", { name: "Location group" }).selectOption("Pyro");
  await list(page).getByText("Pyro Track 1", { exact: true }).click();
  await expect(list(page).getByRole("radio", { name: "Pyro Track 1", exact: true })).toBeChecked();
  await list(page).getByText("Pyro Track 5", { exact: true }).dblclick();
  await list(page).getByRole("button", { name: "Collapse track list" }).click();
  expect(await page.evaluate(() => [window.picks, window.plays, window.collapsed])).toEqual([["cue1", "cue5", "cue5"], 1, 1]);
});

test("a keystroke in the search shows or hides 3,000 rows within a few frames", async ({ page }) => {
  const search = list(page).getByRole("searchbox", { name: "Search tracks" });
  await search.focus();
  // Each step narrows or widens the whole list; the longest is what counts.
  // The imperative list this replaced took about 33 ms to show all 3,000
  // again in Chromium on the CI machine's class of hardware; this takes
  // about the same. The bound is loose, for slower machines: it catches a
  // list that rebuilds its rows.
  const worst = await search.evaluate(async (element) => {
    const box = element as HTMLInputElement;
    let worst = 0;
    for (const text of ["n", "ny", "n", "", "p", "", "t", ""]) {
      const from = performance.now();
      box.value = text;
      box.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
      worst = Math.max(worst, performance.now() - from);
    }
    return worst;
  });
  expect(worst).toBeLessThan(250);
});
