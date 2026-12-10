// Manual migration aid. Run "capture DIR" on each revision after npm run
// build, then "diff BEFORE AFTER". See docs/developing.md, Styles.
import { once } from "node:events";
import { globSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { chromium } from "@playwright/test";
import { mount } from "../browser/component-page.js";
import { live, main, openPlayer, select, showMusicLogic } from "../browser/helpers.js";
import globalSetup from "../browser/global-setup.js";
import { createSiteServer } from "../browser/serve.js";

// Runs in Chromium. A path follows sibling positions so that changing a
// class, id or ARIA label cannot hide a changed style.
async function computedStyles() {
  await document.fonts.ready;
  for (const animation of document.getAnimations()) {
    if (animation instanceof CSSTransition) animation.finish();
    else {
      animation.pause();
      animation.currentTime = 0;
    }
  }
  const result = {};
  function record(key, style) {
    result[key] = Object.fromEntries(Array.from(style, name =>
      [name, style.getPropertyValue(name).replaceAll(location.origin + "/", "/")]));
  }
  function visit(element, key) {
    record(key, getComputedStyle(element));
    for (const pseudo of ["::before", "::after"]) {
      const style = getComputedStyle(element, pseudo);
      if (style.content !== "none" && style.content !== "normal") record(key + pseudo, style);
    }
    if (element.matches("dialog:modal")) record(key + "::backdrop", getComputedStyle(element, "::backdrop"));
    Array.from(element.children).forEach((child, index) =>
      visit(child, key + "/" + child.localName + "[" + (index + 1) + "]"));
  }
  visit(document.documentElement, "html");
  return JSON.stringify(result);
}

async function capture(directory) {
  globalSetup();
  mkdirSync(directory, { recursive: true });
  if (readdirSync(directory).length) throw Error("Choose an empty directory for this capture: " + directory);
  async function save(page, name) {
    // The click that opened a dialog can leave the pointer over its opener
    // until the next mouse move. Compare the same hover state in both builds.
    await page.mouse.move(0, 0);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const target = path.join(directory, name + ".json.gz");
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, gzipSync(await page.evaluate(computedStyles)));
    console.log(name);
  }

  const server = createSiteServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const browser = await chromium.launch({ args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required"] });
    try {
      const context = await browser.newContext({
        baseURL: "http://127.0.0.1:" + server.address().port, viewport: { width: 1400, height: 900 },
      });
      for (const fixture of globSync("src/ui/**/*.page.tsx").sort()) {
        const page = await context.newPage();
        await mount(page, fixture);
        await save(page, path.relative("src/ui", fixture));
        await page.close();
      }
      const page = await context.newPage();
      await page.route("**/snapshot-list.json", route => route.fulfill({ json: [] }));
      await openPlayer(page);
      await select(page, "Calm");
      await save(page, "player/library");
      await main(page).getByRole("button", { name: "L1 Mute" }).click();
      const versions = main(page).getByRole("button", { name: /^Versions/ });
      await versions.click();
      await page.getByRole("tab", { name: "This cue 2" }).waitFor();
      await save(page, "player/versions-and-mixer");
      await page.setViewportSize({ width: 700, height: 900 });
      await save(page, "player/narrow-versions");
      await page.setViewportSize({ width: 1400, height: 900 });
      await versions.click();
      await main(page).getByRole("button", { name: "↓ Export track" }).click();
      const exporter = page.getByRole("dialog", { name: "Export..." });
      await exporter.waitFor();
      await save(page, "player/export");
      await exporter.getByRole("button", { name: "Close" }).click();
      await page.getByRole("button", { name: "Manage versions" }).click();
      const manager = page.getByRole("dialog", { name: "Manage versions" });
      await manager.getByText("1 saved").waitFor();
      await save(page, "player/manage-versions");
      await page.keyboard.press("Escape");
      await showMusicLogic(page);
      await save(page, "player/music-logic");
      await live(page).getByRole("button", { name: "Begin" }).click();
      await live(page).getByRole("button", { name: "Stop", exact: true }).click();
      await live(page).getByRole("button", { name: /^Where next/ }).first().click();
      await page.getByRole("dialog", { name: "Where next" }).waitFor();
      await save(page, "player/where-next");
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function diff(before, after) {
  const files = dir => globSync("**/*.json.gz", { cwd: dir }).sort();
  const left = new Set(files(before)), right = new Set(files(after));
  if (!left.size || !right.size) throw Error("Both directories must contain captured styles");
  const read = (dir, file) => JSON.parse(gunzipSync(readFileSync(path.join(dir, file))));
  let count = 0;
  function difference(...description) {
    console.log(...description);
    count++;
  }
  for (const file of new Set([...left, ...right])) {
    if (!left.has(file) || !right.has(file)) {
      difference(file, left.has(file) ? "page removed" : "page added");
      continue;
    }
    const a = read(before, file), b = read(after, file);
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!a[key] || !b[key]) {
        difference(file, key, a[key] ? "removed" : "added");
        continue;
      }
      for (const name of new Set([...Object.keys(a[key]), ...Object.keys(b[key])])) {
        if (a[key][name] !== b[key][name]) difference(file, key, name, a[key][name], "→", b[key][name]);
      }
    }
  }
  console.log(`${count} differences`);
  if (count) process.exitCode = 1;
}

const [command, ...args] = process.argv.slice(2);
if (command === "capture" && args.length === 1) await capture(args[0]);
else if (command === "diff" && args.length === 2) diff(...args);
else throw Error("Use capture DIRECTORY or diff BEFORE_DIRECTORY AFTER_DIRECTORY");
