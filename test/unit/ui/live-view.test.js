import { gameSyncView } from "../../../src/ui/library/game-sync-view.ts";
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
  predictedNext,
  optionsKey,
  currentIndex,
  rowOptions,
  pickedLabel,
  historyKey,
  liveKeyAction,
  createLiveView,
  lineText,
  removalStatus,
  FAMILIES,
  SHOWN_KEY,
  shownFamilies,
  shownLines,
} from "../../../src/ui/live/view.ts";

import { withFakeDom } from "../../helpers/fake-dom.js";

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

test("the predicted next track shows only where the log ends with the entry playing", () => {
  const entries = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const next = (index, nextTrackName = "Next") =>
    predictedNext({ entries, nextTrackName, current: index == null ? null : { index } });
  assert.equal(next(2), "Next");
  assert.equal(next(0), null, "entries 2 and 3 are there already: no prediction of them");
  assert.equal(next(1), null);
  assert.equal(next(2, null), null, "nothing predicted, as after a Finish");
  assert.equal(next(null), null);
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
  assert.notEqual(optionsKey(options), optionsKey(options.map((o, i) => ({ ...o, key: i + 1 }))), "a key badge coming or going rebuilds");
});

test("a row keeps Continue and Finish and counts the ways on listed in Where next", () => {
  const input = (id, more = {}) => ({ id, kind: "input", label: id, music: "Music " + id, sync: "at the next bar", ...more });
  const e = {
    state: "current",
    selected: "continue",
    options: [{ id: "continue", kind: "own", label: "Continue" }, { id: "finish", kind: "own", label: "Finish" }, input("a"), input("b")],
  };
  const row = rowOptions(e);
  assert.deepEqual(row.quick.map((o) => [o.id, o.key]), [["continue", 1], ["finish", 2]]);
  // The number keys act on the piece playing: other rows show none.
  for (const state of ["past", "ahead"])
    assert.deepEqual(rowOptions({ ...e, state }).quick.map((o) => o.key), [0, 0], state);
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
    // In the page: the end of a drag is heard on the window.
    document.body.append(view.element);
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
    document.body.append(view.element);
    input.focus();
    assert.equal(document.activeElement, input);
    view.update(snapshot("A", "Combat"));
    assert.deepEqual([input.children.length, input.value], [2, "A"]);
    view.update(snapshot("", ""));
    assert.equal(input.value, "A", "a listed value is left alone while focused");
  }));

test("Library parameter knob follows the game target while the rail shows playback", () =>
  withFakeDom(() => {
    let display;
    const { root: panel } = gameSyncView({ id: "s", tracks: [{ id: "t", clips: [] }] }, {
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

test("Game state Reset is available for mixer edits on a cue without game controls", () =>
  withFakeDom(async () => {
    const baseline = { groups: {}, parameters: { p: 10 } };
    let restored;
    const { root: panel } = gameSyncView({ id: "s", tracks: [] }, {
      nodes: {}, settings: {}, custom: true, baseline,
      sync: { groups: {}, parameters: { p: 20 } },
      onReset: state => { restored = state; },
    });
    await panel.find(node => node.textContent === "Reset" && node.tagName === "BUTTON").click();
    assert.deepEqual(restored, baseline);
    assert.notEqual(restored, baseline);
  }));

// A log of two entries; the second sits 8 s into the whole log's 20 s bar.
const logSnapshot = () => {
  const entry = (id, index, offset, history) => ({
    id, name: "Piece " + id, path: [], duration: 10, entry: 1, exit: 9, position: 0,
    state: index ? "current" : "past", offset, history, options: [], layers: null,
    points: { anywhere: false, at: [] }, landings: [],
  });
  return {
    phase: "paused",
    entries: [
      entry("a", 0, 0, [{ at: 2, text: "You set · Mission A → B", kind: "input", input: "M", commands: [3] }]),
      entry("b", 1, 8, [
        { at: 1, text: "Game · Mission B → C", kind: "game", input: "M" },
        { at: 4, text: "Transition to C · Next Bar", kind: "transition", when: 5 },
      ]),
    ],
    current: { index: 1, name: "Piece b", position: 0, duration: 10 },
    timeline: { position: 8, duration: 20, marks: [8] },
    startEvents: [], startEvent: "", conditions: [], parameters: [],
  };
};

test("history lines are focusable rows with a mark slot, their time and text, classed by kind", () =>
  withFakeDom(() => {
    const view = createLiveView({});
    view.update(logSnapshot());
    const rows = view.element.querySelectorAll("li.live-line");
    // Newest entry first: b's two lines, then a's.
    assert.deepEqual(rows.map((r) => r.className), ["live-line kind-game", "live-line kind-transition", "live-line kind-input"]);
    const [game, move] = rows;
    assert.equal(game.getAttribute("tabindex"), "0");
    assert.deepEqual(game.children.map((c) => c.className), ["live-line-mark", "live-line-time", "live-line-text"]);
    assert.equal(game.children[0].getAttribute("aria-hidden"), "true");
    assert.deepEqual([move.children[1].textContent, move.children[2].textContent], ["0:04.0", "Transition to C · Next Bar at 0:05.0"]);
    assert.equal(move.getAttribute("aria-label"), "Seek to 0:04.0: Transition to C · Next Bar at 0:05.0");
  }));

test("pointing at or focusing a history line shows a ghost on its entry's bar and the whole log's", () =>
  withFakeDom(() => {
    const view = createLiveView({});
    view.update(logSnapshot());
    const ghosts = () => view.element.querySelectorAll(".live-ghost");
    const whens = () => view.element.querySelectorAll(".live-ghost-when");
    const shown = (list) => list.filter((g) => !g.hidden).map((g) => g.style.left);
    assert.equal(ghosts().length, 3, "the top bar's and one per entry");
    assert.deepEqual(shown(ghosts()), []);
    const [game, move, mine] = view.element.querySelectorAll("li.live-line");

    move.dispatch("mouseenter");
    // Entry b: 4 s of 10, landing at 5; on the whole bar 8 + 4 of 20, landing at 8 + 5.
    assert.deepEqual(shown(ghosts()), ["60.00%", "40.00%"]);
    assert.deepEqual(shown(whens()), ["65.00%", "50.00%"]);
    assert.ok(whens()[0].classList.contains("pointed"), "the landing looks like a pointed option's");
    assert.deepEqual(ghosts().filter((g) => !g.hidden).map((g) => g.textContent), ["0:12.0", "0:04.0"]);
    view.update(logSnapshot());
    assert.deepEqual(shown(ghosts()), ["60.00%", "40.00%"], "kept across updates");

    // Another line: the first ghost goes; a line with no landing shows none.
    mine.dispatch("focus");
    assert.deepEqual(shown(ghosts()), ["10.00%", "20.00%"]);
    assert.deepEqual(shown(whens()), []);
    move.dispatch("mouseleave");
    assert.deepEqual(shown(ghosts()), ["10.00%", "20.00%"], "leaving another line changes nothing");
    mine.dispatch("blur");
    assert.deepEqual(shown(ghosts()), []);

    game.dispatch("focus");
    assert.deepEqual(shown(ghosts()), ["45.00%", "10.00%"]);
    // The log was cut back to its first entry: the line went with its entry.
    view.update({ ...logSnapshot(), entries: logSnapshot().entries.slice(0, 1), current: null });
    assert.deepEqual(shown(ghosts()), []);
  }));

test("clicking a history line or pressing Enter on it seeks there, and nothing else", () =>
  withFakeDom(() => {
    const seeks = [];
    const view = createLiveView({ onSeek: (index, seconds) => seeks.push([index, seconds]) });
    const snap = logSnapshot();
    view.update(snap);
    const [, move, mine] = view.element.querySelectorAll("li.live-line");
    move.click();
    const enter = mine.dispatch("keydown", { key: "Enter" });
    assert.deepEqual(seeks, [[1, 4], [0, 2]]);
    assert.equal(enter.defaultPrevented, true);
    assert.equal(liveKeyAction(enter, snap, { open: false, pinned: null }), null, "the document's keys leave it alone");
    mine.dispatch("keydown", { key: "Enter", ctrlKey: true });
    mine.dispatch("keydown", { key: "a" });
    assert.equal(seeks.length, 2);
    // The player's keys still work from a focused line.
    const key = (k, code) => liveKeyAction({ key: k, code, target: mine }, snap, { open: false, pinned: null });
    assert.deepEqual(key(" ", "Space"), { type: "play", handler: "onPlayPause" });
    assert.deepEqual(key("w", "KeyW"), { type: "ways", show: true });
  }));

// ── Removing the listener's own lines ──
// Timers the test fires by hand.
const timers = () => {
  const list = [];
  return {
    setTimeout: (fn, ms) => list.push({ fn, ms, live: true }),
    clearTimeout: (id) => id && (list[id - 1].live = false),
    fire: (ms) => list.filter((t) => t.live && t.ms === ms).forEach((t) => ((t.live = false), t.fn())),
    pending: (ms) => list.filter((t) => t.live && t.ms === ms).length,
  };
};
// logSnapshot with a pick on entry b and the log at `key`.
const pickSnapshot = (key = "1:4:1") => {
  const s = logSnapshot();
  s.entries[1].history.push({ at: 6, text: "Chosen: Situation: Battle", kind: "pick", entry: 1, option: "G=B", commands: [4] });
  return { ...s, logKey: key };
};
function removalView(trial = { substantial: false, note: "The music stays the same.", dropped: 0 }) {
  const calls = { seeks: [], trials: [], removes: [], cancels: [] },
    clock = timers();
  const view = createLiveView({
    onSeek: (index, seconds) => calls.seeks.push([index, seconds]),
    onTrial: (line) => (calls.trials.push(line), typeof trial === "function" ? trial(line) : trial),
    onRemove: (line) => calls.removes.push(line),
    onCancelHeld: (id) => calls.cancels.push(id),
  }, clock);
  // In the page, as it is: the document's keys reach only a view shown there.
  document.body.append(view.element);
  view.update(pickSnapshot());
  const rows = () => view.element.querySelectorAll("li.live-line");
  const x = (row) => row.querySelector(".live-line-x");
  return { view, calls, clock, rows, x };
}

test("only the listener's own lines get a ×, a real button with a name", () =>
  withFakeDom(() => {
    const { rows, x } = removalView();
    const [game, move, pick, mine] = rows();
    assert.deepEqual(rows().map((r) => r.className), ["live-line kind-game", "live-line kind-transition", "live-line kind-pick", "live-line kind-input"]);
    assert.deepEqual([x(game), x(move)], [null, null]);
    assert.equal(game.children[0].getAttribute("aria-hidden"), "true", "the others keep their dot");
    for (const [row, name] of [[pick, "Remove this pick"], [mine, "Remove this change"]]) {
      const b = x(row);
      assert.deepEqual([b.tagName, b.type, b.textContent, b.getAttribute("aria-label")], ["BUTTON", "button", "×", name]);
      assert.ok(b.title.startsWith(name));
      assert.equal(row.children[0].getAttribute("aria-hidden"), null);
      assert.ok(row.children[0].classList.contains("has-x"));
    }
  }));

test("a × removes a change that leaves the music as it is at once, and never seeks", () =>
  withFakeDom(() => {
    const { calls, rows, x } = removalView();
    const mine = rows()[3];
    mine.onclick({ target: x(mine) }); // the click, bubbling to the row
    assert.deepEqual(calls.seeks, []);
    x(mine).click();
    assert.deepEqual(calls.seeks, []);
    assert.deepEqual(calls.removes.map((l) => l.input), ["M"]);
    assert.equal(calls.trials.length, 1, "tried first");
  }));

test("pointing at a × tries the removal after a moment, and warns where the music would change", () =>
  withFakeDom(() => {
    const { calls, clock, rows, x } = removalView({ substantial: true, note: "The music stays on A.", dropped: 0 });
    const b = x(rows()[3]);
    b.dispatch("mouseenter");
    b.dispatch("mouseleave");
    clock.fire(150);
    assert.equal(calls.trials.length, 0, "passing over it tries nothing");
    b.dispatch("mouseenter");
    clock.fire(150);
    assert.equal(calls.trials.length, 1);
    assert.ok(b.classList.contains("warn"));
    assert.match(b.title, /The music stays on A\./);
    b.dispatch("focus");
    assert.equal(calls.trials.length, 2, "asked again each time: the session keeps the answer while the log stands");
    assert.deepEqual(calls.removes, []);
  }));

test("a removal that changes the music takes a second click, with what changes said under the line", () =>
  withFakeDom(() => {
    const { calls, rows, x } = removalView({ substantial: true, note: "The music stays on A instead of moving to B at 0:05.2.", dropped: 2 });
    const mine = rows()[3],
      b = x(mine);
    b.click();
    assert.deepEqual(calls.removes, []);
    assert.deepEqual([b.textContent, b.classList.contains("armed"), b.getAttribute("aria-label")], ["Remove?", true, "Confirm: Remove this change"]);
    const note = mine.querySelector(".live-line-note");
    assert.equal(note.textContent, "The music stays on A instead of moving to B at 0:05.2. 2 later picks no longer apply.");
    b.click();
    assert.equal(calls.removes.length, 1);
    assert.equal(b.textContent, "×");
    assert.equal(mine.querySelector(".live-line-note"), null);
    assert.deepEqual(calls.seeks, []);
  }));

test("an armed removal is given up by Escape, leaving the line, blur, time, another line or a change of log", () =>
  withFakeDom(() => {
    const { view, calls, clock, rows, x } = removalView({ substantial: true, note: "Changes.", dropped: 0 });
    const armedNow = () => rows().filter((r) => x(r)?.classList.contains("armed")).length;
    const [, , pick, mine] = rows();
    const arm = (row = mine) => (x(row).click(), assert.equal(armedNow(), 1));

    arm();
    let stopped = false;
    const esc = mine.dispatch("keydown", { key: "Escape", stopPropagation: () => (stopped = true) });
    assert.deepEqual([armedNow(), esc.defaultPrevented, stopped], [0, true, true], "Escape does nothing else");
    arm();
    const away = document.dispatch("keydown", { key: "Escape", target: document.body });
    assert.deepEqual([armedNow(), away.defaultPrevented], [0, true], "from anywhere");
    arm();
    mine.dispatch("mouseleave");
    assert.equal(armedNow(), 0);
    arm();
    x(mine).dispatch("blur", { relatedTarget: mine });
    assert.equal(armedNow(), 1, "focus moving to its own line keeps it");
    x(mine).dispatch("blur", { relatedTarget: null });
    assert.equal(armedNow(), 0);
    arm();
    clock.fire(4000);
    assert.equal(armedNow(), 0);
    arm();
    arm(pick);
    assert.ok(x(pick).classList.contains("armed"), "one line at a time");
    view.update(pickSnapshot("1:5:1"));
    assert.equal(armedNow(), 0, "the log changed");
    assert.equal(pick.querySelector(".live-line-note"), null);
    assert.deepEqual(calls.removes, []);
  }));

test("Delete on a focused line acts as a click on its ×", () =>
  withFakeDom(() => {
    const { calls, rows, x } = removalView({ substantial: true, note: "Changes.", dropped: 0 });
    const [game, , , mine] = rows();
    const del = mine.dispatch("keydown", { key: "Delete" });
    assert.equal(del.defaultPrevented, true);
    assert.ok(x(mine).classList.contains("armed"));
    mine.dispatch("keydown", { key: "Delete" });
    assert.equal(calls.removes.length, 1);
    assert.equal(game.dispatch("keydown", { key: "Delete" }).defaultPrevented, undefined, "nothing on the game's lines");
    // Enter on the × is the ×'s; on the line it seeks.
    mine.dispatch("keydown", { key: "Enter", target: x(mine) });
    assert.deepEqual(calls.seeks, []);
  }));

test("a reused row does not keep another line's armed or warned state", () =>
  withFakeDom(() => {
    const { view, rows, x } = removalView({ substantial: true, note: "Changes.", dropped: 0 });
    const pick = rows()[2];
    x(pick).click();
    assert.ok(x(pick).classList.contains("armed"));
    const s = pickSnapshot();
    s.entries[1].history[2] = { at: 6, text: "You set · Mission C → D", kind: "input", input: "M", commands: [5] };
    view.update(s);
    assert.equal(rows()[2], pick, "the row is reused");
    assert.deepEqual([x(pick).textContent, x(pick).classList.contains("armed"), x(pick).classList.contains("warn")], ["×", false, false]);
    assert.equal(x(pick).getAttribute("aria-label"), "Remove this change");
    assert.equal(pick.querySelector(".live-line-note"), null);
    // A row that comes to show a game line loses its ×.
    s.entries[1].history[2] = { at: 6, text: "Game · Mission D → E", kind: "game", input: "M" };
    view.update(s);
    assert.equal(x(pick), null);
    assert.equal(pick.children[0].getAttribute("aria-hidden"), "true");
  }));

test("a change held back shows as a waiting line whose × cancels it, with no trial", () =>
  withFakeDom(() => {
    const { view, calls, rows, x } = removalView();
    const s = pickSnapshot();
    s.entries[1].history.push({ at: 9, text: "Waiting · Mission → D", kind: "waiting", input: "M" });
    view.update(s);
    const waiting = rows()[3];
    assert.equal(waiting.className, "live-line kind-waiting");
    assert.equal(x(waiting).getAttribute("aria-label"), "Cancel this waiting change");
    waiting.click();
    assert.deepEqual(calls.seeks, [], "its time is still to come");
    x(waiting).click();
    assert.deepEqual([calls.cancels, calls.trials, calls.removes], [["M"], [], []]);
  }));

test("the status line says what was removed", () => {
  assert.equal(removalStatus({ label: "Intensity 0 → 10000", dropped: 0 }), 'Removed "Intensity 0 → 10000"');
  assert.equal(removalStatus({ label: "Situation: Battle", dropped: 1 }), 'Removed "Situation: Battle"; 1 later pick no longer applies');
  assert.equal(removalStatus({ label: "X", dropped: 3 }), 'Removed "X"; 3 later picks no longer apply');
});

// pickSnapshot with the pick and the input change marked as the music
// depending on them, as the session derives it.
const requiredSnapshot = (key) => {
  const s = pickSnapshot(key);
  s.entries[1].history.at(-1).required = "open";
  s.entries[0].history[0].required = "locked";
  return s;
};

test("a × whose line the music probably depends on warns before it is pointed at", () =>
  withFakeDom(() => {
    const { view, calls, rows, x } = removalView();
    view.update(requiredSnapshot());
    const [, , pick, mine] = rows();
    for (const [row, name] of [[pick, "Remove this pick"], [mine, "Remove this change"]]) {
      assert.ok(x(row).classList.contains("warn"), name);
      assert.equal(x(row).title, name + ". The music may depend on it; point here to check.");
      assert.equal(x(row).textContent, "×");
    }
    assert.deepEqual(calls.trials, [], "no trial for that");
    view.update(pickSnapshot());
    assert.ok(!x(mine).classList.contains("warn"), "a line no longer marked is plain again");
    assert.equal(x(mine).title, "Remove this change from the log");
  }));

test("once tried, the trial decides the ×, either way, until the log changes", () =>
  withFakeDom(() => {
    let substantial = false;
    const { view, calls, rows, x } = removalView(() => ({ substantial, note: substantial ? "The music stays on A." : "The music stays the same.", dropped: 0 }));
    view.update(requiredSnapshot());
    const [, , pick, mine] = rows();
    x(mine).dispatch("focus");
    assert.ok(!x(mine).classList.contains("warn"), "the music stays the same after all");
    assert.equal(x(mine).title, "Remove this change from the log");
    view.update(requiredSnapshot());
    assert.ok(!x(mine).classList.contains("warn"), "while the log stands");
    assert.ok(x(pick).classList.contains("warn"), "the other line is not tried yet");
    view.update(requiredSnapshot("1:5:1"));
    assert.ok(x(mine).classList.contains("warn"), "the log changed: the hint again");
    // An unmarked line the trial finds the music changes without warns.
    substantial = true;
    view.update(pickSnapshot("1:6:1"));
    assert.ok(!x(mine).classList.contains("warn"));
    x(mine).dispatch("focus");
    assert.ok(x(mine).classList.contains("warn"));
    assert.match(x(mine).title, /The music stays on A\./);
    assert.equal(calls.trials.length, 2);
  }));

test("a line the music comes to depend on after it was tried warns again", () =>
  withFakeDom(() => {
    const { view, calls, rows, x } = removalView();
    const mine = rows()[3];
    x(mine).dispatch("focus");
    assert.ok(!x(mine).classList.contains("warn"), "tried: the music stays the same");
    // The music plays on, the log only grows, and a piece now read what it set.
    view.update(requiredSnapshot());
    assert.ok(x(mine).classList.contains("warn"), "the newer hint stands");
    assert.equal(x(mine).title, "Remove this change. The music may depend on it; point here to check.");
    x(mine).dispatch("focus");
    assert.ok(!x(mine).classList.contains("warn"), "until it is tried again");
    assert.equal(calls.trials.length, 2);
  }));

test("the second click follows the trial alone, marked or not", () =>
  withFakeDom(() => {
    let substantial = false;
    const { view, calls, rows, x } = removalView(() => ({ substantial, note: "Changes.", dropped: 0 }));
    view.update(requiredSnapshot());
    const [, , pick, mine] = rows();
    x(mine).click();
    assert.equal(calls.removes.length, 1, "marked, but the trial says nothing changes: removed at once");
    substantial = true;
    view.update(pickSnapshot("1:5:1"));
    x(pick).click();
    assert.deepEqual([calls.removes.length, x(pick).classList.contains("armed")], [1, true], "unmarked, but the trial says it changes: armed");
    x(pick).click();
    assert.equal(calls.removes.length, 2);
    assert.equal(calls.trials.length, 2, "the session is asked each time");
  }));

// ── "Filter:": which families of lines the log shows ──
// Ticks or unticks one of the filter's options, as a click on it does.
const flip = (input) => {
  input.checked = !input.checked;
  input.onchange();
};
const memory = (saved = {}) => {
  const map = new Map(Object.entries(saved));
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), map };
};
// logSnapshot with a line of every kind on entry b, in time order.
const everySnapshot = () => {
  const s = pickSnapshot();
  s.entries[1].history = [
    { at: 1, text: "Game · Mission B → C", kind: "game", input: "M" },
    { at: 1.5, text: "Kept start setting · Mission C → B", kind: "kept", input: "M" },
    { at: 2, text: "Music event · Combat Stab", kind: "event" },
    { at: 2.2, text: "Stinger · Hit", kind: "stinger", when: 3 },
    { at: 2.4, text: "Layer swap · L2 → Combat 2", kind: "swap", when: 3 },
    { at: 2.6, text: "Logic timer · Timer · Part 1", kind: "logic" },
    { at: 3, text: "Chosen: Finish", kind: "pick", entry: 1, option: "finish", mark: 96000 },
    { at: 4, text: "Transition to C · Next Bar", kind: "transition", when: 5 },
    { at: 4.5, text: "Bridge · Into C", kind: "bridge" },
    { at: 6, text: "Chosen: Situation: Battle", kind: "pick", entry: 1, option: "G=B", commands: [4] },
    { at: 8, text: "Fade out over 1 s", kind: "playback" },
    { at: 9, text: "Waiting · Mission → D", kind: "waiting", input: "M" },
  ];
  return s;
};
const kindsShown = (view) => view.element.querySelectorAll("li.live-line").map((r) => r.className.replace("live-line kind-", ""));

test("each family of lines holds its kinds; what was saved, else the defaults, says which are shown", () => {
  assert.deepEqual(FAMILIES.map((f) => [f.id, f.label, f.kinds, f.on]), [
    ["yours", "Yours", ["input", "pick", "waiting"], true],
    ["game", "Game state", ["game", "kept"], true],
    ["system", "Music system", ["transition", "playback", "event", "stinger", "swap", "bridge"], true],
    ["logic", "Logic timers", ["logic"], false],
  ]);
  assert.deepEqual(shownFamilies(null), { yours: true, game: true, system: true, logic: false });
  assert.deepEqual(shownFamilies({ logic: true, game: "no", other: true }), { yours: true, game: true, system: true, logic: true });
  const all = everySnapshot().entries[1].history;
  assert.deepEqual(shownLines(all, shownFamilies(null)).map((l) => l.kind).includes("logic"), false);
  assert.deepEqual(shownLines(all, { yours: false, game: false, system: false, logic: true }).map((l) => l.kind), ["logic"]);
  assert.deepEqual(shownLines([{ at: 0, text: "Old" }], { game: true }).length, 1, "a line of no kind is the game's");
});

test("the filter is one labelled group of checkbox options above the log; Logic timers starts off", () =>
  withFakeDom(() => {
    const view = createLiveView({}, { storage: memory() });
    view.update(everySnapshot());
    const group = view.element.querySelector(".live-log-head .live-filter");
    assert.deepEqual([group.getAttribute("role"), group.getAttribute("aria-label")], ["group", "Filter"]);
    assert.ok(group.classList.contains("segmented"));
    assert.equal(group.parentNode.querySelector(".live-label"), null, "its options and their dots say what it is");
    const options = group.querySelectorAll("label.seg-btn");
    assert.deepEqual(options.map((o) => [o.textContent, o.querySelector("input").type, o.querySelector("input").checked]), [
      ["Yours", "checkbox", true],
      ["Game state", "checkbox", true],
      ["Music system", "checkbox", true],
      ["Logic timers", "checkbox", false],
    ]);
    assert.equal(group.querySelectorAll("button").length, 0);
    // Entry b (newest first), then a's line; the logic line is hidden.
    assert.deepEqual(kindsShown(view), ["game", "kept", "event", "stinger", "swap", "pick", "transition", "bridge", "pick", "playback", "waiting", "input"]);
    view.update({ ...everySnapshot(), entries: [] });
    assert.equal(view.element.querySelector(".live-log-head").hidden, true, "no log, no filter");
  }));

test("the predicted next track sits on the filter's row above the log, not among its entries", () =>
  withFakeDom(() => {
    const view = createLiveView({}, { storage: memory() });
    const at = (index) => {
      const s = everySnapshot();
      return { ...s, nextTrackName: "Next up", current: { index, name: "x", position: 0, duration: 1 } };
    };
    const last = everySnapshot().entries.length - 1;
    view.update(at(last));
    const head = view.element.querySelector(".live-log-head"),
      preview = head.querySelector(".live-preview");
    assert.deepEqual([preview.hidden, preview.textContent, preview.getAttribute("aria-label")], [false, "Next up", "Predicted next track: Next up"]);
    assert.deepEqual(head.children.map((c) => c.className.split(" ").at(-1)), ["live-preview", "live-filter"]);
    assert.equal(view.element.querySelector(".live-log .live-preview"), null);
    view.update(at(0));
    assert.equal(preview.hidden, true, "further back the next track is the entry above");
    assert.equal(head.hidden, false, "the filter stays");
  }));

test("a filter option shows or hides its family and is remembered", () =>
  withFakeDom(async () => {
    const storage = memory();
    const view = createLiveView({}, { storage });
    view.update(everySnapshot());
    const [yours, game, system, logic] = view.element.querySelectorAll(".live-filter input");
    flip(logic);
    assert.equal(logic.checked, true);
    assert.ok(kindsShown(view).includes("logic"));
    flip(system);
    flip(game);
    assert.deepEqual(kindsShown(view), ["logic", "pick", "pick", "waiting", "input"]);
    assert.deepEqual(JSON.parse(storage.map.get(SHOWN_KEY)), { yours: true, game: false, system: false, logic: true });
    flip(yours);
    assert.deepEqual(kindsShown(view), ["logic"]);
    assert.equal(view.element.querySelectorAll(".live-history").filter((h) => !h.hidden).length, 1, "an entry with nothing shown hides its list");
    // A new view starts as the listener left it.
    const again = createLiveView({}, { storage });
    again.update(everySnapshot());
    assert.deepEqual(again.element.querySelectorAll(".live-filter input").map((i) => i.checked), [false, false, false, true]);
    assert.deepEqual(kindsShown(again), ["logic"]);
    // Nothing remembered without storage, and the defaults then.
    const none = createLiveView({}, { storage: null });
    none.update(everySnapshot());
    assert.equal(kindsShown(none).includes("logic"), false);
  }));

test("the new kinds of line are classed by kind; Continue and Finish picks get a ×", () =>
  withFakeDom(async () => {
    const view = createLiveView({}, { storage: memory({ [SHOWN_KEY]: JSON.stringify({ logic: true }) }) });
    view.update(everySnapshot());
    const rows = view.element.querySelectorAll("li.live-line");
    const by = (kind) => rows.filter((r) => r.className === "live-line kind-" + kind);
    for (const kind of ["event", "stinger", "swap", "bridge", "logic"]) assert.equal(by(kind).length, 1, kind);
    const [finish] = by("pick");
    assert.equal(finish.querySelector(".live-line-x").getAttribute("aria-label"), "Remove this pick");
    assert.equal(by("stinger")[0].children[2].textContent, "Stinger · Hit at 0:03.0");
    assert.equal(by("swap")[0].querySelector(".live-line-x"), null);
  }));

test("a line a filter hides takes its ghost and its waiting removal with it", () =>
  withFakeDom(async () => {
    const trials = [];
    const view = createLiveView({ onTrial: (line) => (trials.push(line), { substantial: true, note: "Changes.", dropped: 0 }) }, { storage: memory(), ...timers() });
    view.update(everySnapshot());
    const ghosts = () => view.element.querySelectorAll(".live-ghost").filter((g) => !g.hidden).length;
    const [, , system] = view.element.querySelectorAll(".live-filter input");
    // Pointing at a system line, then hiding the system's lines: its row now
    // shows another line, and the ghost goes.
    const stinger = view.element.querySelectorAll("li.live-line").find((r) => r.className === "live-line kind-stinger");
    stinger.dispatch("mouseenter");
    assert.equal(ghosts(), 2);
    flip(system);
    assert.equal(ghosts(), 0);
    assert.notEqual(stinger.line.kind, "stinger");
    // An armed × on the listener's pick, then hiding the listener's lines.
    const [yours] = view.element.querySelectorAll(".live-filter input");
    const pick = view.element.querySelectorAll("li.live-line").find((r) => r.line.option === "finish");
    pick.querySelector(".live-line-x").click();
    assert.ok(pick.querySelector(".live-line-x").classList.contains("armed"));
    flip(yours);
    assert.equal(view.element.querySelectorAll(".live-line-x.armed").length, 0);
    assert.equal(view.element.querySelectorAll(".live-line-note").length, 0);
    assert.equal(trials.length, 1);
  }));

test("a history line says where it lands before its closing remarks", () => {
  assert.equal(lineText({ at: 1, text: "Stop playback" }), "Stop playback");
  assert.equal(lineText({ at: 1, text: "Transition to B · Next Bar", when: 5.2 }), "Transition to B · Next Bar at 0:05.2");
  const line = { at: 136.8, text: "Transition to B · Exit Marker (bridge segment missing) (cancelled)", remarks: " (bridge segment missing) (cancelled)", when: 304.5 };
  assert.equal(lineText(line), "Transition to B · Exit Marker at 5:04.5 (bridge segment missing) (cancelled)");
  assert.equal(lineText({ at: 1, text: "Stinger · Alert (Big)", when: 2 }), "Stinger · Alert (Big) at 0:02.0", "a name's own brackets stay with the name");
});

test("a × pointed at, then reused for another line or taken away, tries nothing", () =>
  withFakeDom(() => {
    const { view, calls, clock, rows, x } = removalView({ substantial: true, note: "Changes.", dropped: 0 });
    const pick = rows()[2];
    x(pick).dispatch("mouseenter");
    const s = pickSnapshot();
    s.entries[1].history[2] = { at: 6, text: "You set · Mission C → D", kind: "input", input: "M", commands: [5] };
    view.update(s);
    assert.equal(rows()[2], pick, "the row is reused");
    assert.equal(clock.pending(150), 0);
    clock.fire(150);
    assert.deepEqual(calls.trials, [], "nobody pointed at the line it shows now");
    // Pointed at again, then the line goes from the list.
    x(pick).dispatch("mouseenter");
    s.entries[1].history.pop();
    view.update(s);
    clock.fire(150);
    assert.deepEqual(calls.trials, []);
    // An update that keeps the line keeps the pointing.
    view.update(pickSnapshot());
    x(rows()[2]).dispatch("mouseenter");
    view.update(pickSnapshot());
    clock.fire(150);
    assert.equal(calls.trials.length, 1);
  }));

test("destroy takes the view's keys off the document and cancels its timers", () =>
  withFakeDom(() => {
    const plays = [];
    const clock = timers();
    const trials = [];
    const view = createLiveView({
      onPlayPause: () => plays.push("play"),
      onTrial: (line) => (trials.push(line), { substantial: true, note: "Changes.", dropped: 0 }),
    }, { storage: memory(), ...clock });
    document.body.append(view.element);
    view.update(pickSnapshot());
    const space = () => document.dispatch("keydown", { key: " ", code: "Space", target: document.body });
    space();
    assert.deepEqual(plays, ["play"]);
    const [, , pick, mine] = view.element.querySelectorAll("li.live-line");
    pick.querySelector(".live-line-x").dispatch("mouseenter");
    mine.querySelector(".live-line-x").click();
    assert.equal(trials.length, 1, "armed");
    assert.equal(clock.pending(150) + clock.pending(4000), 2);
    view.destroy();
    assert.equal(clock.pending(150) + clock.pending(4000), 0);
    space();
    assert.deepEqual(plays, ["play"], "the document's keys no longer reach it");
  }));

test("Game Inputs hold still while the listener is at work in them, then catch up", () =>
  withFakeDom(() => {
    const calls = [];
    const view = createLiveView({ onParameter: (id, value) => calls.push([id, value]) });
    document.body.append(view.element);
    const cond = (id, name) => ({ id, name, value: "", valueName: "", relevant: true, options: [{ id: "A", name: "One" }] });
    const param = (id, name) => ({ id, name, min: 0, max: 1, value: 0.5, initial: 0 });
    const snapshot = (conditions, parameters) => ({
      phase: "playing", entries: [], current: null, startEvents: [], startEvent: "", conditions, parameters,
    });
    const grid = view.element.find((n) => n.classList.contains("live-conditions"));
    const labels = () => grid.children.map((n) => n.title.split(" · ")[0]);
    const control = (label) => view.element.find((n) => n.getAttribute("aria-label") === label);

    view.update(snapshot([cond("G", "Mode")], [param("p", "Speed"), param("q", "Danger")]));
    assert.deepEqual(labels(), ["Mode", "Speed", "Danger"]);
    const speed = control("Speed");

    // The listener takes hold of a slider; the engine then wants another
    // condition first, and the track switch drops the slider's neighbour.
    grid.dispatch("pointerenter");
    speed.dispatch("pointerdown");
    view.update(snapshot([cond("G", "Mode"), cond("H", "Place")], [param("p", "Speed")]));
    assert.deepEqual(labels(), ["Mode", "Speed", "Danger", "Place"], "nothing moves; the new one goes on the end");
    assert.equal(control("Speed"), speed, "the slider in use is the same node");
    assert.ok(grid.children[2].classList.contains("gone"), "what went stays, marked");
    view.update(snapshot([cond("G", "Mode")], [param("p", "Pace")]));
    assert.equal(grid.children[1].querySelector("input"), speed, "not rebuilt for a new name mid-drag");

    // Let go, but still over the grid: it holds while the pointer is there.
    speed.dispatch("pointerup");
    view.update(snapshot([cond("G", "Mode"), cond("H", "Place")], [param("p", "Speed")]));
    assert.deepEqual(labels(), ["Mode", "Speed", "Danger", "Place"]);
    // The pointer leaves: the grid catches up at once, without a new snapshot.
    grid.dispatch("pointerleave");
    assert.deepEqual(labels(), ["Mode", "Place", "Speed"]);
    assert.ok(grid.children.every((n) => !n.classList.contains("gone")));
    assert.equal(control("Speed"), speed, "kept: patched, not rebuilt");
    view.destroy();
  }));

test("an open select holds the grid until it is chosen from or left", () =>
  withFakeDom(() => {
    const view = createLiveView({ onCondition: () => {} });
    document.body.append(view.element);
    const cond = (id, name, options = [{ id: "A", name: "One" }]) => ({ id, name, value: "", valueName: "", relevant: true, options });
    const snapshot = (conditions) => ({
      phase: "playing", entries: [], current: null, startEvents: [], startEvent: "", conditions, parameters: [],
    });
    const grid = view.element.find((n) => n.classList.contains("live-conditions"));
    const select = () => view.element.find((n) => n.getAttribute("aria-label") === "Mode");
    view.update(snapshot([cond("F", "Ship"), cond("G", "Mode")]));
    const mode = select();
    // Pressed open; the pointer may stray over the list, outside the grid.
    mode.dispatch("pointerdown");
    mode.dispatch("pointerup");
    view.update(snapshot([cond("G", "Mode", [{ id: "A", name: "One" }, { id: "B", name: "Two" }])]));
    assert.equal(select(), mode, "an open select is not rebuilt for new options");
    assert.equal(grid.children[1].title, "Mode", "nor moved when one before it goes");
    mode.dispatch("change");
    assert.notEqual(select(), mode, "chosen: the grid catches up");
    assert.equal(select().children.length, 3);
    assert.equal(grid.children.length, 1);
    view.destroy();
  }));

test("a key pressed in the grid holds it a moment", (t) =>
  withFakeDom(() => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const view = createLiveView({});
    document.body.append(view.element);
    const cond = (id, name) => ({ id, name, value: "", valueName: "", relevant: true, options: [{ id: "A", name: "One" }] });
    const snapshot = (conditions) => ({
      phase: "playing", entries: [], current: null, startEvents: [], startEvent: "", conditions, parameters: [],
    });
    const grid = view.element.find((n) => n.classList.contains("live-conditions"));
    view.update(snapshot([cond("F", "Ship"), cond("G", "Mode")]));
    grid.children[1].querySelector("select").dispatch("keydown", { key: "ArrowDown" });
    view.update(snapshot([cond("G", "Mode")]));
    assert.equal(grid.children.length, 2);
    t.mock.timers.tick(1500);
    assert.equal(grid.children.length, 1);
    view.destroy();
  }));

test("a slider whose rail moves mid-drag gives no value the listener did not choose", () =>
  withFakeDom(() => {
    const calls = [];
    const view = createLiveView({ onParameter: (id, value) => calls.push(value) });
    document.body.append(view.element);
    view.update({
      phase: "playing", entries: [], current: null, startEvents: [], startEvent: "", conditions: [],
      parameters: [{ id: "p", name: "Speed", min: 0, max: 100, value: 20, initial: 0 }],
    });
    const input = view.element.find((n) => n.getAttribute("aria-label") === "Speed");
    let rail = { left: 100, width: 200 };
    input.getBoundingClientRect = () => ({ ...rail, top: 0, height: 10 });
    input.dispatch("pointerdown");
    input.value = "30";
    input.oninput();
    // The page reflows: a scrollbar narrows the grid under the pointer.
    rail = { left: 100, width: 180 };
    input.value = "100";
    input.oninput();
    assert.deepEqual(calls, [30], "the jump is not passed on");
    assert.equal(Number(input.value), 30, "the rail shows the last value chosen");
    rail = { left: 100, width: 200 };
    input.value = "40";
    input.oninput();
    assert.deepEqual(calls, [30], "nor anything else until the drag ends");
    input.dispatch("pointerup");
    input.value = "50";
    input.oninput();
    assert.deepEqual(calls, [30, 50], "a new hold works again");
    view.destroy();
  }));
