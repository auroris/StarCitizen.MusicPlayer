import { test, expect } from "@playwright/test";
import { mount, calls } from "../../../../../test/browser/component-page.js";

test.beforeEach(({ page }) => mount(page, new URL("./Transport.page.tsx", import.meta.url)));
const set = (page: import("@playwright/test").Page, changes: object) =>
  page.evaluate((changes) => { window.transport.value = { ...window.transport.value, ...changes }; window.frameClock.wake(); }, changes);

test("the transport names the track and where it plays, and its buttons do what they say", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "MUS_Nyx" })).toBeVisible();
  await expect(page.getByText("Nyx · Delamar")).toBeVisible();
  await page.getByRole("button", { name: "▸ Tracks" }).click();
  await page.getByRole("button", { name: "❚❚ Pause" }).click();
  await page.getByRole("button", { name: "Stop" }).click();
  await page.getByRole("button", { name: "↓ Export track" }).click();
  expect(await calls(page)).toEqual([["tracks"], ["toggle"], ["stop"], ["download"]]);
});

test("the seek bar follows the music and seeks where it is let go", async ({ page }) => {
  await expect(page.getByText("0:30 / 1:30")).toBeVisible();
  await set(page, { position: 45 });
  await expect(page.getByText("0:45 / 1:30")).toBeVisible();
  const seek = page.getByRole("slider", { name: "Seek" });
  await seek.focus();
  await page.keyboard.press("End");
  expect(await calls(page)).toEqual([["seek", 90]]);
});

test("a loop has no seek bar; without the game's audio Play and Stop are off and there is no Export", async ({ page }) => {
  await set(page, { looping: true });
  await expect(page.getByRole("slider", { name: "Seek" })).toHaveCount(0);
  await expect(page.getByText("Looping embedded region")).toBeVisible();
  await expect(page.getByRole("button", { name: "■ Stop loop" })).toBeVisible();
  await set(page, { looping: false, running: false, audioAvailable: false });
  await expect(page.getByRole("button", { name: "▶ Play" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Stop" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "↓ Export track" })).toHaveCount(0);
});
