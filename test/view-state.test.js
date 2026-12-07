import test from "node:test";
import assert from "node:assert/strict";
import { withFakeDom } from "./helpers/fake-dom.js";
import { captureViewState } from "../public/view-state.js";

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
