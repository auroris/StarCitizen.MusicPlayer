import test from "node:test";
import assert from "node:assert/strict";
import { withFakeDom } from "../../helpers/fake-dom.js";
import { captureViewState } from "../../../src/ui/library/view-state.ts";

const make = (tag, cls = "", fields = {}) => {
  const el = document.createElement(tag);
  el.className = cls;
  return Object.assign(el, fields);
};

const search = (cls, start, end) => {
  const input = make("input", cls, { selectionStart: start, selectionEnd: end });
  input.setSelectionRange = (a, b) => (input.range = [a, b]);
  return input;
};

// #desk > #detail > .mix-desk, and a versions pane with a search box.
function page({ mixLeft = 0, deskTop = 0 } = {}) {
  const desk = make("div", "", { id: "desk", scrollTop: deskTop });
  const panel = make("section", "", { id: "detail" });
  panel.append(make("div", "mix-desk", { scrollLeft: mixLeft }));
  desk.append(panel);
  const versionsPane = make("aside", "", { id: "versions-pane" });
  document.body.append(desk, versionsPane);
  return { desk, panel, versionsPane };
}

test("view state: scroll positions survive replacing the panel", () =>
  withFakeDom(() => {
    const { desk, panel, versionsPane } = page({ mixLeft: 120, deskTop: 300 });
    const view = captureViewState({ panel, desk, versionsPane, activeElement: document.body });
    desk.scrollTop = 0;
    const next = make("div", "mix-desk", { scrollLeft: 0 });
    panel.replaceChildren(next);
    view.restore();
    assert.equal(next.scrollLeft, 120);
    assert.equal(desk.scrollTop, 300);
  }));

test("view state: zero scrolls are left alone", () =>
  withFakeDom(() => {
    const { desk, panel } = page();
    const view = captureViewState({ panel, desk });
    const next = make("div", "mix-desk", { scrollLeft: 5 });
    panel.replaceChildren(next);
    desk.scrollTop = 7;
    view.restore();
    assert.equal(next.scrollLeft, 5);
    assert.equal(desk.scrollTop, 7);
  }));

test("view state: a focused search box gets focus and selection back", () =>
  withFakeDom(() => {
    for (const cls of ["var-search", "shared-search"]) {
      const { panel, versionsPane } = page();
      const old = search(cls, 2, 4);
      versionsPane.replaceChildren(old);
      old.focus();
      const view = captureViewState({ panel, versionsPane, activeElement: document.activeElement });
      const next = search(cls, 0, 0);
      versionsPane.replaceChildren(next);
      document.body.focus();
      view.restore();
      assert.equal(document.activeElement, next, cls);
      assert.deepEqual(next.range, [2, 4]);
    }
  }));

test("view state: other focus is not restored; no pane means no focus restore", () =>
  withFakeDom(() => {
    const { panel, versionsPane } = page();
    const other = search("other", 1, 1);
    versionsPane.replaceChildren(other);
    const view = captureViewState({ panel, versionsPane, activeElement: other });
    const next = search("var-search", 0, 0);
    versionsPane.replaceChildren(next);
    view.restore();
    assert.equal(next.range, undefined);

    const old = search("var-search", 3, 3);
    versionsPane.replaceChildren(old);
    const deskOnly = captureViewState({ panel, activeElement: old });
    const again = search("var-search", 0, 0);
    versionsPane.replaceChildren(again);
    deskOnly.restore();
    assert.equal(again.range, undefined);
  }));

test("view state: restores onto the desk that replaced the old one", () =>
  withFakeDom(() => {
    const { panel } = page({ mixLeft: 64 });
    panel.append(make("div", "timeline-section"));
    const view = captureViewState({ panel });
    const next = make("div", "mix-desk", { scrollLeft: 0 });
    const old = panel.querySelector(".mix-desk");
    panel.insertBefore(next, old);
    old.remove();
    view.restore();
    assert.equal(next.scrollLeft, 64);
  }));

// A detail panel as render() builds it: Play, two version pills, a take select.
function controls(panel, { selected = 0 } = {}) {
  const play = make("button", "primary play-btn");
  const pills = [0, 1].map((i) => make("button", i === selected ? "pill active" : "pill"));
  const take = make("select", "take");
  panel.replaceChildren(play, ...pills, make("div", "mix-desk"), take);
  return { play, pills, take };
}

test("view state: a focused control in the panel keeps focus through a rebuild", () =>
  withFakeDom(() => {
    const { desk, panel, versionsPane } = page();
    const before = controls(panel);
    // A pill picked from the keyboard becomes the selected one: another class.
    before.pills[1].focus();
    const view = captureViewState({ panel, desk, versionsPane, activeElement: document.activeElement });
    const after = controls(panel, { selected: 1 });
    // The browser drops focus to <body> when the focused node goes.
    document.body.focus();
    view.restore();
    assert.equal(document.activeElement, after.pills[1]);

    after.take.focus();
    const again = captureViewState({ panel, activeElement: document.activeElement });
    const rebuilt = controls(panel, { selected: 1 });
    assert.equal(document.activeElement, document.body, "dropped without being told");
    again.restore();
    assert.equal(document.activeElement, rebuilt.take);
  }));

test("view state: focus outside the panel, or moved on since, is left alone", () =>
  withFakeDom(() => {
    const { panel, versionsPane } = page();
    controls(panel);
    const outside = make("button", "elsewhere");
    document.body.append(outside);
    outside.focus();
    const view = captureViewState({ panel, versionsPane, activeElement: document.activeElement });
    controls(panel);
    view.restore();
    assert.equal(document.activeElement, outside, "focus not in the panel is not taken");

    const { play } = controls(panel);
    play.focus();
    const moved = captureViewState({ panel, activeElement: document.activeElement });
    controls(panel);
    outside.focus();
    moved.restore();
    assert.equal(document.activeElement, outside, "focus the user moved since stays");

    const { take } = controls(panel);
    take.focus();
    const changed = captureViewState({ panel, activeElement: document.activeElement });
    // The rebuild has a button where the select was: nothing is focused.
    panel.replaceChildren(make("button"), make("button"), make("button"), make("button"));
    document.body.focus();
    changed.restore();
    assert.equal(document.activeElement, document.body);
  }));

test("view state: a rebuild drops focus to <body> with a blur, and restore brings it back", () =>
  withFakeDom(() => {
    const { desk, panel, versionsPane } = page();
    const before = controls(panel);
    const events = [];
    before.take.addEventListener("blur", () => events.push("blur old"));
    before.take.focus();
    const view = captureViewState({ panel, desk, versionsPane, activeElement: document.activeElement });
    const after = controls(panel);
    assert.equal(document.activeElement, document.body, "the focused select went with the rebuild");
    assert.deepEqual(events, ["blur old"]);
    after.take.addEventListener("focus", () => events.push("focus new"));
    view.restore();
    assert.equal(document.activeElement, after.take);
    assert.deepEqual(events, ["blur old", "focus new"]);
  }));

test("view state: restore cannot focus a control the rebuild disabled or made inert", () =>
  withFakeDom(() => {
    const { panel } = page();
    controls(panel).play.focus();
    const view = captureViewState({ panel, activeElement: document.activeElement });
    controls(panel).play.disabled = true;
    view.restore();
    assert.equal(document.activeElement, document.body, "a disabled Play takes no focus");

    controls(panel).play.focus();
    const again = captureViewState({ panel, activeElement: document.activeElement });
    controls(panel);
    panel.inert = true;
    again.restore();
    assert.equal(document.activeElement, document.body, "nor does anything in an inert panel");
  }));
