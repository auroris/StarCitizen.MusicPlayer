import test from "node:test";
import assert from "node:assert/strict";
import { withFakeDom } from "../../helpers/fake-dom.js";
import { memoryStorage } from "../../helpers/memory-storage.js";
import { prefs } from "../../../src/state/prefs.ts";
import { SIDEBAR_MIN, clampSidebar, createSidebar, sidebarMax } from "../../../src/ui/shell/sidebar.ts";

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

class FakeObserver {
  static last = null;
  constructor(fn) {
    this.fn = fn;
    this.observed = [];
    FakeObserver.last = this;
  }
  observe(el) {
    this.observed.push(el);
  }
}

function setup(initial = {}) {
  const storage = memoryStorage(initial);
  const make = (tag, fields = {}) => {
    const el = document.createElement(tag);
    el.style.setProperty = (name, value) => (el.style[name] = value);
    return Object.assign(el, fields);
  };
  const els = {
    workspace: make("div", { clientWidth: 1200 }),
    sidebar: make("aside", { offsetWidth: 300 }),
    collapseBtn: make("button"),
    divider: make("div"),
    versions: make("div", { offsetWidth: 200 }),
  };
  const api = createSidebar({ ...els, prefs: prefs(storage), ResizeObserver: FakeObserver });
  return { ...els, api, storage };
}

test("sidebar: restores a saved width of at least the minimum", () =>
  withFakeDom(() => {
    assert.equal(setup({ "sc-music-sidebar-width": "250" }).workspace.style["--sidebar-width"], "250px");
    assert.equal(setup({ "sc-music-sidebar-width": "120" }).workspace.style["--sidebar-width"], undefined);
    assert.equal(setup({ "sc-music-sidebar-width": "x" }).workspace.style["--sidebar-width"], undefined);
    assert.equal(setup().workspace.style["--sidebar-width"], undefined);
  }));

test("sidebar: arrow keys resize within the clamp and save the width", () =>
  withFakeDom(() => {
    const s = setup();
    const key = (k, fields = {}) => {
      const e = { key: k, preventDefault: () => (e.prevented = true), ...fields };
      s.divider.onkeydown(e);
      return e;
    };
    assert.ok(key("ArrowRight").prevented);
    assert.equal(s.workspace.style["--sidebar-width"], "316px");
    assert.equal(s.storage.map.get("sc-music-sidebar-width"), "300"); // the sidebar's rendered width
    key("ArrowLeft");
    assert.equal(s.workspace.style["--sidebar-width"], "284px");
    s.sidebar.offsetWidth = 900;
    key("ArrowRight");
    assert.equal(s.workspace.style["--sidebar-width"], "640px"); // 1200 - 200 - 360
    assert.equal(s.storage.map.get("sc-music-sidebar-width"), "900");
    assert.equal(key("ArrowRight", { altKey: true }).prevented, undefined);
    assert.equal(key("Enter").prevented, undefined);
  }));

test("sidebar: the observer keeps the divider's aria range current", () =>
  withFakeDom(() => {
    const s = setup();
    assert.equal(s.divider.getAttribute("aria-valuemin"), "160");
    assert.deepEqual(FakeObserver.last.observed, [s.workspace, s.sidebar, s.versions]);
    FakeObserver.last.fn();
    assert.equal(s.divider.getAttribute("aria-valuemax"), "640");
    assert.equal(s.divider.getAttribute("aria-valuenow"), "300");
  }));

test("sidebar: collapse, expand and toggle are remembered", () =>
  withFakeDom(() => {
    const s = setup();
    assert.equal(s.workspace.classList.contains("sidebar-collapsed"), false);
    assert.equal(s.sidebar.inert, false);
    s.collapseBtn.click();
    assert.equal(s.workspace.classList.contains("sidebar-collapsed"), true);
    assert.equal(s.sidebar.inert, true);
    assert.equal(s.storage.map.get("sc-music-sidebar-collapsed"), "1");
    s.api.setCollapsed(false);
    assert.equal(s.workspace.classList.contains("sidebar-collapsed"), false);
    assert.equal(s.storage.map.get("sc-music-sidebar-collapsed"), "0");
    s.api.setCollapsed();
    assert.equal(s.sidebar.inert, true);
    s.api.setCollapsed();
    assert.equal(s.sidebar.inert, false);

    const restored = setup({ "sc-music-sidebar-collapsed": "1" });
    assert.equal(restored.workspace.classList.contains("sidebar-collapsed"), true);
    assert.equal(restored.sidebar.inert, true);
  }));

test("sidebar: storage failures only mean nothing is remembered", () =>
  withFakeDom(() => {
    const broken = {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("denied");
      },
    };
    const make = (tag, fields = {}) => {
      const el = document.createElement(tag);
      el.style.setProperty = (name, value) => (el.style[name] = value);
      return Object.assign(el, fields);
    };
    const workspace = make("div", { clientWidth: 1200 }),
      sidebar = make("aside", { offsetWidth: 300 });
    const api = createSidebar({
      workspace,
      sidebar,
      collapseBtn: null,
      divider: make("div"),
      versions: make("div", { offsetWidth: 0 }),
      prefs: prefs(broken),
      ResizeObserver: FakeObserver,
    });
    assert.doesNotThrow(() => api.setCollapsed(true));
    assert.equal(sidebar.inert, true);
  }));

test("sidebar: collapsed, it is inert: nothing in it keeps or takes focus", () =>
  withFakeDom(() => {
    const s = setup();
    const item = document.createElement("button");
    s.sidebar.append(item);
    s.workspace.append(s.sidebar, s.divider, s.versions);
    document.body.append(s.workspace, s.collapseBtn);
    item.focus();
    assert.equal(document.activeElement, item);
    s.api.setCollapsed(true);
    assert.equal(document.activeElement, document.body, "focus inside falls out");
    item.focus();
    assert.equal(document.activeElement, document.body, "and cannot come back");
    s.api.setCollapsed(false);
    item.focus();
    assert.equal(document.activeElement, item);
  }));
