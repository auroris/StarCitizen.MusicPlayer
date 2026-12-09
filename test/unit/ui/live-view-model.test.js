import test from "node:test";
import assert from "node:assert/strict";
import {
  optionIndex, fraction, playAction, layersLabel, newestFirst, predictedNext, optionsKey, currentIndex, rowOptions,
  pickedLabel, historyKey, liveKeyAction, liveTransportModel, lineText, removalStatus, FAMILIES, SHOWN_KEY, shownFamilies, shownLines,
} from "../../../src/ui/live/view-model.ts";
import { typingTarget } from "../../../src/ui/primitives/ui.ts";
import { timeLabel } from "../../../src/ui/primitives/SeekBar/model.ts";

// The pure half of Music Logic's view: what it shows and what a key does.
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

test("each family of lines holds its kinds; what was saved, else the defaults, says which are shown", () => {
  assert.deepEqual(FAMILIES.map((f) => [f.id, f.label, f.kinds, f.on]), [
    ["yours", "Yours", ["input", "pick", "waiting"], true],
    ["game", "Game state", ["game", "kept"], true],
    ["system", "Music system", ["transition", "playback", "event", "stinger", "swap", "bridge"], true],
    ["logic", "Logic timers", ["logic"], false],
  ]);
  assert.deepEqual(shownFamilies(null), { yours: true, game: true, system: true, logic: false });
  assert.deepEqual(shownFamilies({ logic: true, game: "no", other: true }), { yours: true, game: true, system: true, logic: true });
  const all = [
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
  assert.deepEqual(shownLines(all, shownFamilies(null)).map((l) => l.kind).includes("logic"), false);
  assert.deepEqual(shownLines(all, { yours: false, game: false, system: false, logic: true }).map((l) => l.kind), ["logic"]);
  assert.deepEqual(shownLines([{ at: 0, text: "Old" }], { game: true }).length, 1, "a line of no kind is the game's");
});

test("a history line says where it lands before its closing remarks", () => {
  assert.equal(lineText({ at: 1, text: "Stop playback" }), "Stop playback");
  assert.equal(lineText({ at: 1, text: "Transition to B · Next Bar", when: 5.2 }), "Transition to B · Next Bar at 0:05.2");
  const line = { at: 136.8, text: "Transition to B · Exit Marker (bridge segment missing) (cancelled)", remarks: " (bridge segment missing) (cancelled)", when: 304.5 };
  assert.equal(lineText(line), "Transition to B · Exit Marker at 5:04.5 (bridge segment missing) (cancelled)");
  assert.equal(lineText({ at: 1, text: "Stinger · Alert (Big)", when: 2 }), "Stinger · Alert (Big) at 0:02.0", "a name's own brackets stay with the name");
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
