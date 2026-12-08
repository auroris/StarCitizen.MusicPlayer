import test from "node:test";
import assert from "node:assert/strict";
import { liveKeyAction, liveTransportModel, createLiveView, typingTarget } from "../public/live-view.js";
import { typingTarget as uiTypingTarget } from "../public/ui.js";
import { withFakeDom } from "./helpers/fake-dom.js";

const entry = (extra = {}) => ({
  id: "e1",
  name: "Calm",
  state: "current",
  position: 1,
  duration: 10,
  entry: 0,
  exit: 0,
  options: [
    { id: "cont", label: "Continue" },
    { id: "G=B", label: "Combat", kind: "input", needs: [] },
  ],
  selected: null,
  ...extra,
});
const snap = (extra = {}) => ({
  phase: "playing",
  entries: [entry()],
  current: { index: 0, name: "Calm" },
  startEvents: [],
  startEvent: "",
  conditions: [],
  parameters: [],
  ...extra,
});
const ways = { open: false, pinned: null, when: "last" };
const key = (k, extra = {}) => ({ key: k, target: { tagName: "BODY" }, ...extra });

test("live-view shares ui.js's typingTarget", () => {
  assert.equal(typingTarget, uiTypingTarget);
  assert.equal(uiTypingTarget({ tagName: "DIV", isContentEditable: true }), true);
});

test("liveKeyAction maps keys to actions and lets the rest through", () => {
  const s = snap();
  for (const [ev, expected, label] of [
    [key("1"), { type: "choose", index: 0, id: "cont", when: "soon" }, "a quick option picks soon"],
    [key("2"), { type: "choose", index: 0, id: "G=B", when: "last" }, "an input change uses the window's timing"],
    [key("3"), null, "no third option"],
    [key("x"), null, "unbound key"],
    [key(" ", { code: "Space" }), { type: "play", handler: "onPlayPause" }, "space pauses"],
    [key(" ", { code: "Space", target: { tagName: "BUTTON" } }), null, "space on a button is the button's"],
    [key("z", { ctrlKey: true }), { type: "history", handler: "onUndo" }, "ctrl+z"],
    [key("Z", { metaKey: true, shiftKey: true }), { type: "history", handler: "onRedo" }, "cmd+shift+z"],
    [key("y", { ctrlKey: true }), { type: "history", handler: "onRedo" }, "ctrl+y"],
    [key("1", { ctrlKey: true }), null, "modified number key"],
    [key("1", { repeat: true }), null, "auto-repeat"],
    [key("1", { target: { tagName: "INPUT", type: "text" } }), null, "typing"],
    [key("1", { target: { tagName: "DIV", isContentEditable: true } }), null, "typing in contentEditable"],
    [key("w"), { type: "ways", show: true }, "w opens Where next"],
    [key("W"), { type: "ways", show: true }, "W too"],
  ])
    assert.deepEqual(liveKeyAction(ev, s, ways), expected, label);

  assert.deepEqual(liveKeyAction(key("w"), s, { ...ways, open: true }), { type: "ways", show: false });
  assert.deepEqual(liveKeyAction(key("w"), s, { ...ways, open: true, pinned: "e0" }), { type: "ways", show: true },
    "a window pinned to another row follows playback instead of closing");
  assert.equal(liveKeyAction(key("1"), null, ways), null, "no snapshot yet");
  assert.equal(liveKeyAction(key(" ", { code: "Space", defaultPrevented: true }), s, ways), null,
    "a key a control already handled");
  assert.equal(liveKeyAction(key("1"), snap({ entries: [entry({ state: "past" })] }), ways), null, "no current entry");
  assert.deepEqual(liveKeyAction(key(" ", { code: "Space" }), snap({ phase: "setup" }), ways), { type: "play", handler: "onBegin" });
  assert.deepEqual(liveKeyAction(key(" ", { code: "Space" }), snap({ starting: true }), ways), { type: "play", handler: null });
});

test("liveTransportModel sets the top bar for each phase", () => {
  const setup = liveTransportModel(snap({ phase: "setup", entries: [], current: null }));
  assert.equal(setup.playText, "▶ Play");
  assert.equal(setup.playTitle, "Begin");
  assert.equal(setup.stopDisabled, true);
  assert.equal(setup.resetDisabled, true);
  assert.equal(setup.saveDisabled, true);
  assert.equal(setup.title, "Music Logic");
  assert.equal(setup.titleTip, "");
  assert.equal(setup.kicker, "");
  assert.equal(setup.seekDisabled, true);
  assert.equal(setup.downloadText, "↓ Export mix");
  assert.equal(setup.downloadDisabled, true);

  const playing = liveTransportModel(snap({ canUndo: true, canDownload: true }));
  assert.equal(playing.playText, "❚❚ Pause");
  assert.equal(playing.playTitle, "Pause (Space)");
  assert.equal(playing.stopDisabled, false);
  assert.equal(playing.undoDisabled, false);
  assert.equal(playing.redoDisabled, true);
  assert.equal(playing.downloadDisabled, false);
  assert.equal(playing.title, "Calm");
  assert.equal(playing.kicker, "#1 of 1");

  const starting = liveTransportModel(snap({ phase: "setup", starting: true }));
  assert.deepEqual(
    [starting.playText, starting.playTitle, starting.playLoading, starting.playDisabled, starting.stopDisabled],
    ["Loading", "Starting playback", true, true, false],
  );
  const busy = liveTransportModel(snap({ busy: "Rendering…", canDownload: true }));
  assert.deepEqual([busy.downloadText, busy.downloadDisabled, busy.loadDisabled], ["Rendering…", true, true]);
  assert.equal(liveTransportModel(snap({ phase: "stopped" })).stopDisabled, true);
});

test("document key presses reach the live view's actions", () =>
  withFakeDom(() => {
    const calls = [];
    const view = createLiveView({
      onChoose: (...args) => calls.push(["choose", ...args]),
      onPlayPause: () => calls.push(["playPause"]),
      onUndo: () => calls.push(["undo"]),
    });
    document.body.append(view.element);
    view.update(snap());
    const press = (k, extra) => document.dispatch("keydown", { key: k, target: document.body, ...extra });

    const ev = press("1");
    assert.equal(ev.defaultPrevented, true);
    press(" ", { code: "Space" });
    press("z", { ctrlKey: true });
    press("x");
    assert.deepEqual(calls, [["choose", 0, "cont", "soon"], ["playPause"], ["undo"]]);

    const ways = view.element.querySelector(".where-next");
    assert.equal(ways.hidden, true);
    press("w");
    assert.equal(ways.hidden, false, "W opens Where next");
    press("Escape");
    assert.equal(ways.hidden, false, "Escape is the window's own, not the document's");
    press("w");
    assert.equal(ways.hidden, true, "W again closes it");

    const dialog = document.createElement("dialog");
    document.body.append(dialog);
    dialog.showModal();
    assert.equal(press("1").defaultPrevented, undefined, "an open dialog takes the keys");
    dialog.close();
    view.element.hidden = true;
    press("1");
    view.element.hidden = false;
    assert.equal(calls.length, 3, "a hidden view ignores the keys");
    press("1");
    assert.equal(calls.length, 4);
  }));

test("number badges show only on the piece the keys act on, and every way of closing Where next redraws its row button", () =>
  withFakeDom(async () => {
    const view = createLiveView({ onChoose() {} });
    document.body.append(view.element);
    // Their onclick (ui.js button) runs a microtask later, hence the awaits.
    // Paused, so only the view's own redraws change what it shows.
    const s = snap({
      phase: "paused",
      entries: [entry({ id: "e0", name: "Before", state: "past" }), entry()],
      current: { index: 1, name: "Calm" },
    });
    view.update(s);
    const rows = () => view.element.querySelectorAll("li.live-entry");
    const badges = (node) => node.querySelectorAll(".live-option-key").map((k) => k.textContent);
    const [current, past] = rows(); // newest first
    assert.deepEqual(badges(current.querySelector(".live-quick")), ["1"]);
    assert.deepEqual(badges(past.querySelector(".live-quick")), [], "a past row's Continue has no key");

    const win = view.element.querySelector(".where-next");
    const more = (row) => row.querySelector(".live-more");
    await more(past).onclick();
    assert.equal(win.hidden, false);
    assert.equal(more(past).getAttribute("aria-expanded"), "true", "the row button redraws on opening");
    assert.deepEqual(badges(win), [], "pinned to a past piece, the window shows no keys");
    await win.querySelector(".where-next-close").onclick();
    assert.equal(win.hidden, true);
    assert.equal(more(past).getAttribute("aria-expanded"), "false", "the × redraws the row button");
    assert.equal(more(past).classList.contains("selected"), false);

    await more(current).onclick();
    assert.deepEqual(badges(win), ["1", "2"], "following the piece playing, the keys show");
    assert.equal(more(current).getAttribute("aria-expanded"), "true");
    win.dispatch("keydown", { key: "Escape", target: win });
    assert.equal(more(current).getAttribute("aria-expanded"), "false", "Escape redraws the row button");

    await more(past).onclick();
    const follow = [...win.querySelectorAll("button")].find((b) => b.textContent === "Follow playback");
    await follow.onclick();
    assert.equal(more(past).getAttribute("aria-expanded"), "false", "Follow playback redraws both rows");
    assert.equal(more(current).getAttribute("aria-expanded"), "true");
    await more(current).onclick();
    assert.equal(win.hidden, true);
    assert.equal(more(current).getAttribute("aria-expanded"), "false", "the row button closes it, redrawn");
  }));

// Keys as the browser delivers them: to the focused element, bubbling up to
// the document, where the live view listens.
function mountedView(s = snap()) {
  const calls = [];
  const view = createLiveView({
    onChoose: (...args) => calls.push(["choose", ...args]),
    onPlayPause: () => calls.push(["playPause"]),
    onUndo: () => calls.push(["undo"]),
  });
  document.body.append(view.element);
  view.update(s);
  // What reaches the document after the view's own listener there.
  const reached = [];
  document.addEventListener("keydown", (ev) => reached.push(ev.key));
  const type = (node, k, extra) => node.dispatch("keydown", { key: k, ...extra });
  return { view, calls, reached, type };
}

// Enough ways on for the window to show its filter.
const manyOptions = () => {
  const inputs = Array.from({ length: 9 }, (_, i) => ({ id: "G=" + i, label: "Input " + i, kind: "input", needs: [] }));
  return snap({ entries: [entry({ options: [{ id: "cont", label: "Continue" }, ...inputs] })] });
};

test("keys pressed on a focused control bubble to the live view's shortcuts", () =>
  withFakeDom(() => {
    const { view, calls, reached, type } = mountedView();
    const more = view.element.querySelector(".live-more");
    more.focus();
    assert.equal(document.activeElement, more);
    assert.equal(type(more, "1").defaultPrevented, true, "a number key on a button picks");
    assert.deepEqual(calls, [["choose", 0, "cont", "soon"]]);
    type(more, " ", { code: "Space" });
    assert.equal(calls.length, 1, "Space on a focused button is the button's");
    type(more, "z", { ctrlKey: true });
    assert.deepEqual(calls.at(-1), ["undo"]);
    assert.deepEqual(reached, ["1", " ", "z"], "the keys go on up to the document");
  }));

test("typing in the Where next filter triggers no shortcut", () =>
  withFakeDom(() => {
    const { view, calls, type } = mountedView(manyOptions());
    const win = view.element.querySelector(".where-next");
    type(document.body, "w");
    assert.equal(win.hidden, false);
    const filter = win.querySelector(".where-next-filter");
    filter.focus();
    assert.equal(document.activeElement, filter);
    for (const k of ["1", "2", "w", " "]) type(filter, k, k === " " ? { code: "Space" } : {});
    assert.deepEqual(calls, [], "no pick, no play");
    assert.equal(win.hidden, false, "w typed in the filter leaves the window open");
  }));

test("Escape in the Where next window stays there: the document never sees it", () =>
  withFakeDom(() => {
    const { view, reached, type } = mountedView(manyOptions());
    const win = view.element.querySelector(".where-next");
    type(document.body, "w");
    reached.length = 0;
    const filter = win.querySelector(".where-next-filter");
    filter.focus();
    filter.value = "comb";
    filter.oninput();
    type(filter, "Escape");
    assert.equal(filter.value, "", "the first Escape clears the filter");
    assert.equal(win.hidden, false);
    type(filter, "Escape");
    assert.equal(win.hidden, true, "the second closes the window");
    assert.deepEqual(reached, [], "neither reached the document's handlers");
    assert.equal(document.activeElement, document.body, "the hidden window's filter lost focus");
    type(document.body, "Escape");
    assert.deepEqual(reached, ["Escape"], "an Escape elsewhere still does");
  }));

test("a focused quick option keeps focus when the music moves on and its row redraws", { todo: "public/live-view.js buildOptions() replaces the row's buttons when the key badges go, dropping focus to <body> (bug)" }, () =>
  withFakeDom(() => {
    const view = createLiveView({ onChoose() {} });
    document.body.append(view.element);
    view.update(snap());
    const row = () => view.element.querySelector("li.live-entry:has(.live-option)");
    const cont = row().querySelector(".live-option");
    cont.focus();
    assert.equal(document.activeElement, cont);
    // The next piece comes up: this row is past now, its Continue has no key.
    view.update(snap({
      entries: [entry({ state: "past" }), entry({ id: "e2", name: "Next" })],
      current: { index: 1, name: "Next" },
    }));
    assert.notEqual(document.activeElement, document.body, "focus is not lost");
    assert.equal(document.activeElement.textContent, "Continue", "it stays on that row's Continue");
  }));
