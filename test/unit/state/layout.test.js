import test from "node:test";
import assert from "node:assert/strict";
import { memoryStorage } from "../../helpers/memory-storage.js";
import { prefs } from "../../../src/state/prefs.ts";
import { SIDEBAR_MIN, clampSidebar, createLayout, sidebarMax } from "../../../src/state/layout.ts";

test("sidebar clamp: table", () => {
  const rows = [
    // [width, workspace, versions, expected]
    [300, 1200, 0, 300],
    [100, 1200, 0, SIDEBAR_MIN],
    [160, 1200, 0, 160],
    [900, 1200, 0, 840],
    [900, 1200, 300, 540],
    [500, 400, 0, SIDEBAR_MIN], // no room: the minimum wins
    [100, 400, 0, SIDEBAR_MIN],
    [NaN, 1200, 0, NaN],
  ];
  for (const [width, ws, vw, expected] of rows)
    assert.equal(clampSidebar(width, ws, vw), expected, `${width} in ${ws}-${vw}`);
  assert.equal(sidebarMax(1200, 300), 540);
  assert.equal(sidebarMax(300, 300), SIDEBAR_MIN);
});

const layout = (initial = {}) => {
  const storage = memoryStorage(initial);
  return { storage, layout: createLayout(prefs(storage)) };
};

test("layout: restores a saved width of at least the minimum", () => {
  assert.equal(layout({ "sc-music-sidebar-width": "250" }).layout.sidebarWidth.value, 250);
  assert.equal(layout({ "sc-music-sidebar-width": "120" }).layout.sidebarWidth.value, null);
  assert.equal(layout({ "sc-music-sidebar-width": "x" }).layout.sidebarWidth.value, null);
  assert.equal(layout().layout.sidebarWidth.value, null);
});

test("layout: a resize is clamped; the drawn width is what is saved", () => {
  const { layout: l, storage } = layout();
  l.resize(316, 1200, 200);
  assert.equal(l.sidebarWidth.value, 316);
  l.resize(916, 1200, 200);
  assert.equal(l.sidebarWidth.value, 640); // 1200 - 200 - 360
  l.saveWidth(640);
  assert.equal(storage.map.get("sc-music-sidebar-width"), "640");
});

test("layout: collapse, expand and toggle are remembered", () => {
  const { layout: l, storage } = layout();
  assert.equal(l.sidebarCollapsed.value, false);
  l.toggleSidebar(true);
  assert.equal(l.sidebarCollapsed.value, true);
  assert.equal(storage.map.get("sc-music-sidebar-collapsed"), "1");
  l.toggleSidebar(false);
  assert.equal(storage.map.get("sc-music-sidebar-collapsed"), "0");
  l.toggleSidebar();
  assert.equal(l.sidebarCollapsed.value, true);
  l.toggleSidebar();
  assert.equal(l.sidebarCollapsed.value, false);
  assert.equal(layout({ "sc-music-sidebar-collapsed": "1" }).layout.sidebarCollapsed.value, true);
});

test("layout: storage failures only mean nothing is remembered", () => {
  const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  const l = createLayout(prefs(broken));
  assert.equal(l.sidebarWidth.value, null);
  assert.doesNotThrow(() => l.toggleSidebar(true));
  assert.equal(l.sidebarCollapsed.value, true);
});
