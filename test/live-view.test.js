import { gameSyncView } from "../public/game-sync-view.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  optionIndex,
  typingTarget,
  fraction,
  playAction,
  layersLabel,
  timeLabel,
  newestFirst,
  optionsKey,
  currentIndex,
  rowOptions,
  pickedLabel,
  historyKey,
  createLiveView,
} from "../public/live-view.js";

// Just enough DOM for createLiveView to build and patch its nodes.
class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.style = {};
    this.attrs = {};
    this.listeners = {};
    this.className = "";
    this.ownText = "";
    this.value = "";
  }
  get classList() {
    const node = this;
    const list = () => node.className.split(/\s+/).filter(Boolean);
    const set = (c, on) => {
      const rest = list().filter((x) => x !== c);
      node.className = (on ? [...rest, c] : rest).join(" ");
    };
    return {
      contains: (c) => list().includes(c),
      add: (c) => set(c, true),
      remove: (c) => set(c, false),
      toggle: (c, on = !list().includes(c)) => (set(c, on), on),
    };
  }
  get textContent() {
    return this.ownText + this.children.map((c) => c.textContent).join("");
  }
  set textContent(text) {
    this.ownText = String(text);
    for (const c of this.children) c.parentNode = null;
    this.children = [];
  }
  get lastChild() {
    return this.children.at(-1) ?? null;
  }
  get isConnected() {
    return true;
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  getAttribute(name) {
    return this.attrs[name] ?? null;
  }
  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }
  dispatch(type) {
    for (const fn of this.listeners[type] ?? []) fn();
  }
  insertBefore(node, ref) {
    node.remove();
    const i = ref ? this.children.indexOf(ref) : -1;
    this.children.splice(i < 0 ? this.children.length : i, 0, node);
    node.parentNode = this;
    return node;
  }
  append(...nodes) {
    for (const n of nodes) this.insertBefore(n, null);
  }
  appendChild(node) {
    return this.insertBefore(node, null);
  }
  replaceChildren(...nodes) {
    this.textContent = "";
    this.append(...nodes);
  }
  remove() {
    if (!this.parentNode) return;
    const siblings = this.parentNode.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentNode = null;
  }
  add(option) {
    this.appendChild(option);
  }
  closest() {
    return null;
  }
  find(test) {
    for (const c of this.children) {
      if (test(c)) return c;
      const hit = c.find(test);
      if (hit) return hit;
    }
    return null;
  }
}

// Like a real <select>, a value no option carries leaves nothing selected,
// and so does removing the selected option.
class FakeSelect extends FakeNode {
  get value() {
    return this.children.some((o) => o.value === this.picked) ? this.picked : "";
  }
  set value(v) {
    this.picked = this.children.some((o) => o.value === String(v)) ? String(v) : "";
  }
}

function withFakeDom(fn) {
  const saved = { document: globalThis.document, Option: globalThis.Option };
  globalThis.document = {
    createElement: (tag) => (tag === "select" ? new FakeSelect(tag) : new FakeNode(tag)),
    addEventListener() {},
    querySelector: () => null,
    activeElement: null,
  };
  globalThis.Option = class extends FakeNode {
    constructor(text, value) {
      super("option");
      this.textContent = text;
      this.value = value;
    }
  };
  try {
    return fn();
  } finally {
    Object.assign(globalThis, saved);
  }
}

test("number keys pick options 1-9 and ignore everything else", () => {
  assert.equal(optionIndex("1", 6), 0);
  assert.equal(optionIndex("6", 6), 5);
  assert.equal(optionIndex("7", 6), -1);
  assert.equal(optionIndex("0", 6), -1);
  assert.equal(optionIndex("a", 6), -1);
  assert.equal(optionIndex("10", 12), -1);
  assert.equal(typingTarget({ tagName: "SELECT" }), true);
  assert.equal(typingTarget({ tagName: "INPUT" }), true);
  assert.equal(typingTarget({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(typingTarget({ tagName: "BUTTON" }), false);
  assert.equal(typingTarget(null), false);
});

test("Ctrl or Cmd with Z undoes; with Shift+Z or Y it redoes", () => {
  const key = (key, mods = {}) => historyKey({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
  assert.equal(key("z", { ctrlKey: true }), "undo");
  assert.equal(key("Z", { metaKey: true, shiftKey: true }), "redo");
  assert.equal(key("y", { ctrlKey: true }), "redo");
  assert.equal(key("z"), "");
  assert.equal(key("z", { ctrlKey: true, altKey: true }), "");
  assert.equal(key("x", { ctrlKey: true }), "");
});

test("the main button begins, pauses or plays by phase", () => {
  assert.equal(playAction("setup").handler, "onBegin");
  assert.deepEqual(
    [playAction("playing").text, playAction("playing").handler],
    ["❚❚ Pause", "onPlayPause"],
  );
  assert.equal(playAction("paused").text, "▶ Play");
  assert.equal(playAction("stopped").handler, "onPlayPause");
});

test("times, progress and layers format compactly", () => {
  assert.equal(fraction(30, 120), 0.25);
  assert.equal(fraction(200, 120), 1);
  assert.equal(fraction(5, 0), 0);
  assert.equal(timeLabel(43.9, 128), "0:43 / 2:08");
  assert.equal(layersLabel({ total: 6, audible: 4 }), "4/6 layers");
  assert.equal(layersLabel({ total: 0, audible: 0 }), "");
});

test("the log shows newest first and keeps each entry's index", () => {
  const entries = [{ id: "a" }, { id: "b", state: "current" }, { id: "c" }];
  assert.deepEqual(
    newestFirst(entries).map((x) => [x.entry.id, x.index]),
    [
      ["c", 2],
      ["b", 1],
      ["a", 0],
    ],
  );
  assert.equal(currentIndex(entries), 1);
  assert.equal(currentIndex([{ state: "past" }]), -1);
});

test("choice buttons rebuild only when the options themselves change", () => {
  const options = [
    { id: "continue", label: "Continue", detail: "" },
    { id: "c2", label: "Combat 2", detail: "next bar" },
  ];
  assert.equal(optionsKey(options), optionsKey(options.map((o) => ({ ...o }))));
  assert.notEqual(
    optionsKey(options),
    optionsKey([...options, { id: "qt", label: "Quantum", detail: "" }]),
  );
});

test("a row keeps Continue and Finish and counts the ways on listed in Where next", () => {
  const input = (id, more = {}) => ({ id, kind: "input", label: id, music: "Music " + id, sync: "at the next bar", ...more });
  const e = {
    selected: "continue",
    options: [{ id: "continue", kind: "own", label: "Continue" }, { id: "finish", kind: "own", label: "Finish" }, input("a"), input("b")],
  };
  const row = rowOptions(e);
  assert.deepEqual(row.quick.map((o) => [o.id, o.key]), [["continue", 1], ["finish", 2]]);
  assert.equal(row.ways, 2);
  assert.equal(row.picked, null);
  assert.equal(pickedLabel(e, null), "");
  const picked = rowOptions({ ...e, selected: "b" }).picked;
  assert.equal(picked.key, 4, "its number key is its place among all the options");
  assert.equal(pickedLabel({ waiting: false }, picked), "→ Music b · at the next bar");
  assert.equal(pickedLabel({ waiting: true }, picked), "→ Music b · at the last decision point");
});

test("a game-parameter slider survives a range change mid-drag", () =>
  withFakeDom(() => {
    const calls = [];
    const view = createLiveView({
      onParameter: (id, value, gesture) => calls.push({ id, value, gesture }),
    });
    const snapshot = (p) => ({
      phase: "playing",
      entries: [],
      current: null,
      startEvents: [],
      startEvent: "",
      conditions: [],
      parameters: [{ id: "lvl", name: "Game level", initial: 0, ...p }],
    });
    const slider = () =>
      view.element.find((n) => n.getAttribute("aria-label") === "Game level");

    view.update(snapshot({ min: 0, max: 1, value: 0.2 }));
    const input = slider();
    input.dispatch("pointerdown");
    input.value = "0.8";
    input.oninput();
    // Crossing a threshold widens the range the session reports.
    view.update(snapshot({ min: 0, max: 2, value: 0.8, actual: 0.4, initial: 0.5 }));
    assert.equal(input.style.backgroundSize, "40% 3px, 100% 3px");
    assert.equal(Number(input.value), 0.8);
    assert.equal(slider(), input, "the slider under the pointer is kept");
    assert.equal(input.dataset.drag, "yes");
    assert.equal(String(input.max), "1", "the range waits for the drag to end");
    input.value = "0.9";
    input.oninput();
    assert.equal(calls.length, 2);
    assert.equal(calls[1].gesture, calls[0].gesture, "one gesture, one history line");

    input.dispatch("pointerup");
    view.update(snapshot({ min: 0, max: 2, value: 0.9, initial: 0.5 }));
    assert.equal(input.max, "2");
    view.update(snapshot({ min: 0, max: 0.5, value: 0.4, initial: 0.5 }));
    assert.equal(slider(), input);
    assert.deepEqual([input.min, input.max, Number(input.value)], ["0", "0.5", 0.4]);
    input.ondblclick();
    assert.equal(Number(input.value), 0.5, "double-click uses the latest default");
  }));

test("a condition set to a value its container does not test still shows that value", () =>
  withFakeDom(() => {
    const view = createLiveView({});
    const snapshot = (value, valueName) => ({
      phase: "playing",
      entries: [],
      current: null,
      startEvents: [],
      startEvent: "",
      parameters: [],
      conditions: [{
        id: "G", name: "Mission", value, valueName, relevant: true,
        options: [{ id: "A", name: "Combat" }],
      }],
    });
    const select = () => view.element.find((n) => n.getAttribute("aria-label") === "Mission");

    view.update(snapshot("X", "Escort"));
    const input = select();
    assert.equal(input.value, "X");
    assert.equal(input.lastChild.textContent, "Escort");
    view.update(snapshot("X", "Escort"));
    assert.equal(input.children.length, 3, "added once, not on every update");
    view.update(snapshot("A", "Combat"));
    assert.equal(select(), input, "the select is patched, not rebuilt");
    assert.deepEqual([input.children.length, input.value], [2, "A"]);
    view.update(snapshot("", ""));
    assert.deepEqual([input.children.length, input.value], [2, ""]);

    // A focused select keeps what the listener is choosing, but cannot keep
    // showing an option that has just been taken away.
    view.update(snapshot("X", "Escort"));
    document.activeElement = input;
    view.update(snapshot("A", "Combat"));
    assert.deepEqual([input.children.length, input.value], [2, "A"]);
    view.update(snapshot("", ""));
    assert.equal(input.value, "A", "a listed value is left alone while focused");
  }));

test("Library parameter knob follows the game target while the rail shows playback", () =>
  withFakeDom(() => {
    let display;
    const panel = gameSyncView({ id: "s", tracks: [{ id: "t", clips: [] }] }, {
      nodes: { t: { SwitchParams: { uGroupID: "g" } } },
      settings: { switchGroups: { g: { parameter: "p", points: [[0, "a"], [100, "b"]] } } },
      sync: { groups: {}, parameters: {} },
      registerParameter: (id, update) => { assert.equal(id, "p"); display = update; },
    });
    const knob = panel.find(n => n.type === "range");
    display(80, 30);
    assert.equal(Number(knob.value), 80);
    assert.equal(knob.style.backgroundSize, "30% 3px, 100% 3px");
    display(20, 25);
    assert.equal(Number(knob.value), 20);
    assert.equal(knob.style.backgroundSize, "25% 3px, 100% 3px");
  }));
