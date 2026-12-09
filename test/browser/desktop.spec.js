// The desktop app (Electron) on the made-up install: the host works, the
// renderer it builds or ships is served whole, and the player runs in it.
// Behaviour itself is covered on the web player.
//
// It runs the app from this checkout, building the renderer from source; with
// SC_DESKTOP_APP set to a packaged app's executable (npx electron-builder
// --linux dir), it runs that, on the renderer build it ships. On Linux it
// needs a display: xvfb-run -a npx playwright test --project=desktop.
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect } from "./fixtures.js";
import { FIXTURE } from "./paths.js";
import {
  select, track, trackList, main, expectPlaying, playedAtLeast, focusPage, shownRecordings,
  showMusicLogic, live, liveTitle,
} from "./helpers.js";

const ROOT = path.resolve(import.meta.dirname, "../..");

// The app is driven over the Chrome DevTools Protocol, as the smoke test
// does: a packaged app's fuses turn off the Node inspector that Playwright's
// own Electron launcher needs.
async function launch(profile) {
  const packaged = process.env.SC_DESKTOP_APP;
  const executable = packaged ? path.resolve(packaged) : createRequire(import.meta.url)("electron");
  const child = spawn(executable, [
    ...(packaged ? [] : [ROOT]), "--user-data-dir=" + profile, "--remote-debugging-port=0", "--mute-audio",
    ...(process.platform === "linux" ? ["--no-sandbox"] : []),
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const endpoint = await new Promise((resolve, reject) => {
    let said = "";
    const timer = setTimeout(() => reject(Error("The app did not start:\n" + said)), 60_000);
    child.stderr.on("data", (data) => {
      said += data;
      const found = /DevTools listening on (ws:\/\/\S+)/.exec(said);
      if (found) {
        clearTimeout(timer);
        resolve(found[1]);
      }
    });
    child.on("exit", (code) => reject(Error("The app quit (" + code + "):\n" + said)));
  });
  const browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  const page = context.pages().find((p) => p.url().startsWith("scmusic:")) ?? await context.waitForEvent("page");
  return { child, browser, page };
}

let app, page, profile;
test.beforeAll(async () => {
  // A profile of its own, whose settings name the made-up install.
  profile = fs.mkdtempSync(path.join(os.tmpdir(), "sc-desktop-"));
  fs.writeFileSync(path.join(profile, "install.json"), JSON.stringify([FIXTURE]));
  app = await launch(profile);
  page = app.page;
});
test.afterAll(async () => {
  if (app) {
    const exited = new Promise((done) => app.child.exitCode === null ? app.child.once("exit", done) : done());
    await app.browser.close().catch(() => {});
    app.child.kill();
    await Promise.race([exited, new Promise((done) => setTimeout(done, 10_000))]);
  }
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
// One app for the file: each test goes on from where the last left it.
test.describe.configure({ mode: "serial" });

test("the desktop app indexes the install and lists its tracks", async () => {
  await expect(trackList(page).getByRole("radio")).toHaveCount(3, { timeout: 60_000 });
  await expect(page.getByRole("banner").getByRole("button", { name: "LIVE / 9.9.901.1" })).toBeVisible();
});

test("the desktop app plays a track", async () => {
  await select(page, "Calm");
  expect(await shownRecordings(page)).toEqual([501, 502]);
  await focusPage(page);
  await page.keyboard.press("Enter");
  await expectPlaying(page);
  await playedAtLeast(page, 1);
  await page.keyboard.press("Space");
});

test("the desktop app runs Music Logic", async () => {
  await showMusicLogic(page);
  await live(page).getByRole("button", { name: "Begin" }).click();
  await expect(liveTitle(page)).toHaveText("Calm · Part 1 of 2");
  await expect(live(page).getByRole("button", { name: "❚❚ Pause" })).toBeVisible();
  await live(page).getByRole("button", { name: "❚❚ Pause" }).click();
});

test("the desktop app's export dialog opens and closes", async () => {
  await page.getByRole("radio", { name: "Library" }).click();
  await select(page, "Combat");
  await main(page).getByRole("button", { name: "↓ Export track" }).click();
  const dialog = page.getByRole("dialog", { name: "Export..." });
  await expect(dialog.getByRole("combobox", { name: "Format" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
