import test from "node:test";
import assert from "node:assert/strict";
import { createOptionsWindow } from "../../../src/ui/live/options.ts";
import { withFakeDom } from "../../helpers/fake-dom.js";
import { memoryStorage } from "../../helpers/memory-storage.js";

const STORE = "sc-music.where-next";
const snapshot = {
  entries: [{
    id: "e1",
    name: "Calm",
    state: "current",
    selected: null,
    options: [
      { id: "cont", label: "Continue" },
      { id: "G=B", label: "Combat", music: "Battle", kind: "input", needs: [{ name: "Mode", valueName: "Combat" }] },
    ],
  }],
};
const keep = (w) => w.element.querySelector('input[type="checkbox"]');

test("only local destinations have listening history highlights", () =>
  withFakeDom(() => {
    const w = createOptionsWindow({});
    for (const elsewhere of [false, true]) {
      for (const [status, highlight] of [["Unheard music", "unheard"], ["Includes unheard music", "unheard"], ["Music unknown", null], ["Heard before", "heard"]]) {
        w.update({ entries: [{ ...snapshot.entries[0], options: [{ id: "choice", kind: "input", label: "Choice", status, elsewhere }] }] });
        w.show();
        const button = w.element.querySelector(".where-next-option");
        assert.equal(button.classList.contains("heard"), !elsewhere && highlight === "heard");
        assert.equal(button.classList.contains("unheard"), !elsewhere && highlight === "unheard");
        assert.equal(button.querySelector(".where-next-status").textContent, status);
      }
    }
  }));
const escape = (w, target = w.element) =>
  w.element.dispatch("keydown", { key: "Escape", target });

test("the Where next window remembers Keep open and timing through its storage", () =>
  withFakeDom(() => {
    const storage = memoryStorage({ [STORE]: JSON.stringify({ keep: true, when: "last" }) });
    const w = createOptionsWindow({ onChoose() {} }, { storage });
    assert.equal(keep(w).checked, true);
    assert.equal(w.when, "last");
    keep(w).checked = false;
    keep(w).onchange();
    assert.deepEqual(JSON.parse(storage.map.get(STORE)), { keep: false, when: "last" });
    const fresh = createOptionsWindow({ onChoose() {} }, { storage: memoryStorage() });
    assert.equal(keep(fresh).checked, false);
    assert.equal(fresh.when, "soon");
    const broken = createOptionsWindow({ onChoose() {} }, {
      storage: { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } },
    });
    assert.doesNotThrow(() => keep(broken).onchange(), "storage errors are swallowed");
    assert.equal(createOptionsWindow({}).when, "soon", "no storage outside a browser window");
  }));

test("Escape clears the filter first, then closes the window", () =>
  withFakeDom(() => {
    const w = createOptionsWindow({ onChoose() {} }, { storage: memoryStorage() });
    w.update(snapshot);
    w.show();
    assert.equal(w.open, true);
    assert.equal(w.element.querySelector(".where-next-from").textContent, "from #1 · Calm");
    const filter = w.element.querySelector(".where-next-filter");
    filter.value = "battle";
    filter.oninput();
    const ev = escape(w, filter);
    assert.equal(w.open, true, "the first Escape empties the filter");
    assert.equal(filter.value, "");
    assert.ok(ev.stopPropagation);
    escape(w);
    assert.equal(w.open, false);
    escape(w);
    assert.equal(w.open, false);
  }));

test("a pick closes the window unless Keep open is ticked", () =>
  withFakeDom(() => {
    const picks = [];
    const storage = memoryStorage();
    const w = createOptionsWindow({ onChoose: (...a) => picks.push(a) }, { storage });
    w.update(snapshot);
    w.show();
    const option = () => w.element.querySelector(".where-next-option");
    assert.equal(option().querySelector("strong").textContent, "Battle");
    assert.equal(option().querySelector(".where-next-needs").textContent, "Mode: Combat");
    option().onclick();
    assert.deepEqual(picks, [[0, "G=B", "soon"]]);
    assert.equal(w.open, false);

    keep(w).checked = true;
    keep(w).onchange();
    w.show();
    option().onclick();
    assert.equal(w.open, true, "kept open after a pick");
    assert.equal(JSON.parse(storage.map.get(STORE)).keep, true);
    const reopened = createOptionsWindow({ onChoose() {} }, { storage });
    assert.equal(keep(reopened).checked, true, "Keep open persists");
  }));

test("dragging starts on the window's head but not on its buttons", () =>
  withFakeDom(() => {
    const w = createOptionsWindow({}, { storage: memoryStorage() });
    const head = w.element.querySelector(".where-next-head");
    const close = head.querySelector(".where-next-close");
    head.dispatch("pointerdown", { button: 0, target: close });
    assert.equal(head.listeners.pointermove, undefined, "a button press is no drag");
    head.dispatch("pointerdown", { button: 0, target: head, clientX: 0, clientY: 0 });
    assert.equal(head.listeners.pointermove.length, 1);
    head.dispatch("pointerup", {});
    assert.equal(head.listeners.pointermove.length, 0, "released on pointerup");
  }));

test("pointing at an audition says so; rebuilding the rows or closing lets go", () =>
  withFakeDom(() => {
    const considered = [];
    const w = createOptionsWindow({ onChoose() {}, onConsider: (p) => considered.push(p) }, { storage: memoryStorage() });
    w.update(snapshot);
    w.show();
    assert.deepEqual(considered, [null], "new rows: nothing is pointed at");
    const audition = w.element.querySelector(".where-next-audition");
    audition.onpointerenter();
    assert.deepEqual(considered.at(-1), { index: 0, id: "G=B", when: "soon" });
    audition.onfocus();
    assert.equal(considered.length, 3);
    w.update(snapshot);
    assert.equal(considered.length, 3, "the same options: what was got ready stays");
    w.update({ entries: [{ ...snapshot.entries[0], id: "e2", options: [...snapshot.entries[0].options, { id: "G=C", label: "Calm", music: "Rest", kind: "input" }] }] });
    assert.equal(considered.at(-1), null, "the options were worked out anew");
    const count = considered.length;
    w.hide();
    assert.equal(considered.length, count + 1);
    assert.equal(considered.at(-1), null, "the window closed");
    w.hide();
    assert.equal(considered.length, count + 1, "already closed");
  }));
