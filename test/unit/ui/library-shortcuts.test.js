import test from "node:test";
import assert from "node:assert/strict";
import { libraryKeyAction, libraryKeyHandler } from "../../../src/ui/library/shortcuts.ts";
import { adjacentVariation } from "../../../src/catalog/variation-state.ts";
import { typingTarget } from "../../../src/ui/primitives/ui.ts";
import { withFakeDom } from "../../helpers/fake-dom.js";

const base = {
  liveMode: false,
  dialogOpen: false,
  typing: false,
  focus: "page",
  paneOpen: false,
  canBack: true,
  canForward: true,
  selected: true,
  audioAvailable: true,
  hasVariations: true,
  looping: false,
  auditioning: false,
  playing: false,
};

const key = (k, fields = {}) => ({ key: k, code: "", ...fields });
const space = (fields = {}) => ({ key: " ", code: "Space", ...fields });
const act = (e, state = {}) => libraryKeyAction(e, { ...base, ...state });

test("library keys: table of keys and guards", () => {
  const rows = [
    // [label, event, state, expected]
    ["Ctrl+B toggles the sidebar", key("b", { ctrlKey: true }), {}, { type: "sidebar" }],
    ["Cmd+B toggles the sidebar", key("b", { metaKey: true }), {}, { type: "sidebar" }],
    ["Ctrl+Shift+B (capital) too", key("B", { ctrlKey: true, shiftKey: true }), {}, { type: "sidebar" }],
    ["Ctrl+B is left to an open dialog", key("b", { ctrlKey: true }), { dialogOpen: true }, null],
    ["Ctrl+B works while typing", key("b", { ctrlKey: true }), { typing: true }, { type: "sidebar" }],
    ["Ctrl+B works on repeat", key("b", { ctrlKey: true, repeat: true }), {}, { type: "sidebar" }],
    ["plain b does nothing", key("b"), {}, null],
    ["Alt+Left goes back", key("ArrowLeft", { altKey: true }), {}, { type: "history", step: -1 }],
    ["Alt+Left needs history", key("ArrowLeft", { altKey: true }), { canBack: false }, null],
    ["Alt+Left is left to a dialog", key("ArrowLeft", { altKey: true }), { dialogOpen: true }, null],
    ["Alt+Left works while typing", key("ArrowLeft", { altKey: true }), { typing: true }, { type: "history", step: -1 }],
    ["Alt+Right goes forward", key("ArrowRight", { altKey: true }), {}, { type: "history", step: 1 }],
    ["Alt+Right needs history", key("ArrowRight", { altKey: true }), { canForward: false }, null],
    ["Alt+Right is left to a dialog", key("ArrowRight", { altKey: true }), { dialogOpen: true }, null],
    ["Escape closes the open pane", key("Escape"), { paneOpen: true }, { type: "closePane" }],
    ["Escape works while typing", key("Escape"), { paneOpen: true, typing: true }, { type: "closePane" }],
    ["Escape with the pane shut does nothing", key("Escape"), {}, null],
    ["Escape is left to a dialog", key("Escape"), { paneOpen: true, dialogOpen: true }, null],
    ["Space plays", space(), {}, { type: "play" }],
    ["Space pauses a playing segment", space(), { playing: true }, { type: "pause" }],
    ["Space stops a loop", space(), { looping: true, playing: true }, { type: "stop" }],
    ["Space stops an audition", space(), { auditioning: true }, { type: "stop" }],
    ["Space needs a selection", space(), { selected: false }, null],
    ["Space needs audio", space(), { audioAvailable: false }, null],
    ["Space belongs to a focused button", space(), { focus: "button" }, null],
    ["Space belongs to a focused input", space(), { focus: "input" }, null],
    ["Space belongs to another radio group", space(), { focus: "radio" }, null],
    ["Space in the track list plays", space(), { focus: "list" }, { type: "play" }],
    ["Space in the track list pauses", space(), { focus: "list", playing: true }, { type: "pause" }],
    ["Enter plays the track from its start", key("Enter"), {}, { type: "begin" }],
    ["Enter in the track list too", key("Enter"), { focus: "list", playing: true }, { type: "begin" }],
    ["Enter on a slider too", key("Enter"), { focus: "slider" }, { type: "begin" }],
    ["Enter belongs to a focused button", key("Enter"), { focus: "button" }, null],
    ["Enter is left to typing", key("Enter"), { typing: true }, null],
    ["Enter ignores repeats", key("Enter", { repeat: true }), {}, null],
    ["Enter needs a selection", key("Enter"), { selected: false }, null],
    ["Enter needs audio", key("Enter"), { audioAvailable: false }, null],
    ["Ctrl+Enter does nothing", key("Enter", { ctrlKey: true }), {}, null],
    ["Up selects the track above", key("ArrowUp"), {}, { type: "track", step: -1 }],
    ["Down selects the track below", key("ArrowDown"), { focus: "list" }, { type: "track", step: 1 }],
    ["Down on a button too", key("ArrowDown"), { focus: "button" }, { type: "track", step: 1 }],
    ["held Down keeps going", key("ArrowDown", { repeat: true }), {}, { type: "track", step: 1 }],
    ["Down works without a selection", key("ArrowDown"), { selected: false, audioAvailable: false }, { type: "track", step: 1 }],
    ["Down belongs to a slider", key("ArrowDown"), { focus: "slider" }, null],
    ["Down belongs to another radio group", key("ArrowDown"), { focus: "radio" }, null],
    ["Down is left to typing", key("ArrowDown"), { typing: true }, null],
    ["Down is left to a dialog", key("ArrowDown"), { dialogOpen: true }, null],
    ["Shift+Down is the browser's", key("ArrowDown", { shiftKey: true }), {}, null],
    ["Left steps back a version", key("ArrowLeft"), {}, { type: "variation", step: -1 }],
    ["Right steps on a version", key("ArrowRight"), { focus: "list" }, { type: "variation", step: 1 }],
    ["held Right keeps stepping", key("ArrowRight", { repeat: true }), {}, { type: "variation", step: 1 }],
    ["Right without versions stays put", key("ArrowRight"), { hasVariations: false }, { type: "none" }],
    ["Right belongs to a slider", key("ArrowRight"), { focus: "slider" }, null],
    ["Right is left to typing", key("ArrowRight"), { typing: true }, null],
    ["Shift+Right is the browser's", key("ArrowRight", { shiftKey: true }), {}, null],
    ["Space belongs to a focused summary", space(), { focus: "button" }, null],
    ["Space ignores repeats", space({ repeat: true }), {}, null],
    ["Space is left to typing", space(), { typing: true }, null],
    ["Space is left to a dialog", space(), { dialogOpen: true }, null],
    ["Ctrl+Space does nothing", space({ ctrlKey: true }), {}, null],
    ["Meta+Space does nothing", space({ metaKey: true }), {}, null],
    ["Alt+Space does nothing", space({ altKey: true }), {}, null],
    ["[ goes to the previous variation", key("["), {}, { type: "variation", step: -1 }],
    ["] goes to the next variation", key("]"), {}, { type: "variation", step: 1 }],
    ["[ needs variations", key("["), { hasVariations: false }, null],
    ["] needs variations", key("]"), { hasVariations: false }, null],
    ["[ works on a focused button", key("["), { focus: "button" }, { type: "variation", step: -1 }],
    ["[ works without audio", key("["), { audioAvailable: false }, { type: "variation", step: -1 }],
    ["[ ignores repeats", key("[", { repeat: true }), {}, null],
    ["] is left to typing", key("]"), { typing: true }, null],
    ["] is left to a dialog", key("]"), { dialogOpen: true }, null],
    // Layouts that type [ and ] with AltGr (Ctrl+Alt on Windows) or Option.
    ["AltGr+[ (Ctrl+Alt) goes back", key("[", { ctrlKey: true, altKey: true }), {}, { type: "variation", step: -1 }],
    ["AltGr+] (AltGraph) goes on", key("]", { getModifierState: (m) => m === "AltGraph" }), {}, { type: "variation", step: 1 }],
    ["Option+] goes on", key("]", { altKey: true }), {}, { type: "variation", step: 1 }],
    ["AltGr+] needs variations", key("]", { ctrlKey: true, altKey: true }), { hasVariations: false }, null],
    ["AltGr+] is left to typing", key("]", { ctrlKey: true, altKey: true }), { typing: true }, null],
    ["Ctrl+] does nothing", key("]", { ctrlKey: true }), {}, null],
    ["Cmd+[ does nothing", key("[", { metaKey: true }), {}, null],
    ["Cmd+Option+[ does nothing", key("[", { metaKey: true, altKey: true }), {}, null],
    ["Ctrl+Alt+Space does nothing", space({ ctrlKey: true, altKey: true }), {}, null],
    ["other keys do nothing", key("x"), {}, null],
  ];
  for (const [label, e, state, expected] of rows)
    assert.deepEqual(act(e, state), expected, label);
});

test("library keys: Music Logic mode owns every key", () => {
  for (const e of [
    key("b", { ctrlKey: true }),
    key("ArrowLeft", { altKey: true }),
    key("Escape"),
    space(),
    key("["),
  ])
    assert.equal(act(e, { liveMode: true, paneOpen: true }), null);
});

test("library keys: a key a focused control already handled is left to it", () => {
  // The fader readout (<output role="button">) resets on Space and
  // preventDefaults; the shortcut must not toggle playback as well.
  assert.equal(act(space({ defaultPrevented: true }), { focus: "page" }), null);
  assert.equal(act(key("]", { defaultPrevented: true })), null);
  assert.equal(act(key("b", { ctrlKey: true, defaultPrevented: true })), null);
  assert.deepEqual(act(space(), { focus: "page" }), { type: "play" });
});

// The Library's parts, as libraryKeyHandler reads and drives them.
function keyHarness({ live = false, links = false, playing = false, dialog = false } = {}) {
  const done = [];
  const selection = {
    selected: {},
    segment: { id: "b" },
    choices: ["a", "b", "c"],
    history: { canBack: () => true, canForward: () => false },
    navigateHistory: (step) => done.push(["history", step]),
  };
  const playback = {
    looping: () => false,
    auditioning: () => false,
    playing: () => playing,
    stop: () => done.push(["stop"]),
    pause: () => done.push(["pause"]),
    play: () => (done.push(["play"]), Promise.reject(Error("no audio"))),
  };
  const handler = libraryKeyHandler({
    isLive: () => live,
    linksActive: () => links,
    selection,
    playback,
    panes: { open: true },
    audioAvailable: () => true,
    toggleSidebar: () => done.push(["sidebar"]),
    closeVersionsPane: () => done.push(["closePane"]),
    selectVariation: (id) => done.push(["variation", id]),
    adjacentVariation,
    stepTrack: (step) => done.push(["track", step]),
    typingTarget: (node) => node?.tagName === "INPUT",
    onStatus: (text) => done.push(["status", text]),
    doc: { activeElement: { tagName: "BODY" }, querySelector: () => (dialog ? {} : null) },
  });
  const press = (key, extra = {}) => {
    const e = { key, code: key === " " ? "Space" : "", defaultPrevented: false, ...extra };
    e.preventDefault = () => (e.defaultPrevented = true);
    handler(e);
    return e;
  };
  return { press, done };
}

test("the Library's keydown carries out the action its state gives", async () => {
  const { press, done } = keyHarness();
  assert.equal(press("b", { ctrlKey: true }).defaultPrevented, true);
  press("ArrowLeft", { altKey: true });
  press("Escape");
  press("]");
  press("[");
  press(" ");
  await Promise.resolve();
  assert.equal(press("x").defaultPrevented, false);
  assert.deepEqual(done, [
    ["sidebar"], ["history", -1], ["closePane"], ["variation", "c"], ["variation", "a"], ["play"], ["status", "no audio"],
  ]);
  const playing = keyHarness({ playing: true });
  playing.press(" ");
  assert.deepEqual(playing.done, [["pause"]]);
});

test("the Library's keys stand aside for Music Logic, page links' Alt+arrows and dialogs", () => {
  const live = keyHarness({ live: true });
  assert.equal(live.press("b", { ctrlKey: true }).defaultPrevented, false);
  const links = keyHarness({ links: true });
  assert.equal(links.press("ArrowLeft", { altKey: true }).defaultPrevented, false);
  links.press("Escape");
  assert.deepEqual(links.done, [["closePane"]]);
  const dialog = keyHarness({ dialog: true });
  dialog.press("Escape");
  dialog.press(" ");
  assert.deepEqual(dialog.done, []);
});

test("the Library's window listener hears keys bubbling from the focused control", () =>
  withFakeDom(() => {
    const done = [];
    const handler = libraryKeyHandler({
      isLive: () => false,
      linksActive: () => false,
      selection: {
        selected: {},
        segment: { id: "b" },
        choices: ["a", "b", "c"],
        history: { canBack: () => false, canForward: () => false },
      },
      playback: { looping: () => false, auditioning: () => false, playing: () => false, play: (at) => (done.push(at === 0 ? ["begin"] : ["play"]), Promise.resolve()) },
      panes: { open: true },
      audioAvailable: () => true,
      toggleSidebar: () => done.push(["sidebar"]),
      closeVersionsPane: () => done.push(["closePane"]),
      selectVariation: (id) => done.push(["variation", id]),
      adjacentVariation,
      typingTarget,
      onStatus: () => {},
      doc: document,
    });
    // As app.js wires it, on the window.
    document.defaultView.addEventListener("keydown", handler);
    const panel = document.createElement("section");
    const play = document.createElement("button");
    const search = document.createElement("input");
    search.type = "search";
    const fader = document.createElement("input");
    fader.type = "range";
    const results = document.createElement("div");
    results.id = "results";
    const row = document.createElement("input");
    row.type = "radio";
    results.append(row);
    panel.append(play, search, fader, results);
    document.body.append(panel);
    const press = (node, key, extra = {}) =>
      node.dispatch("keydown", { key, code: key === " " ? "Space" : "", ...extra });

    play.focus();
    assert.equal(press(play, " ").defaultPrevented, undefined, "Space on a focused button is the button's");
    assert.equal(press(play, "]").defaultPrevented, true);
    search.focus();
    press(search, "[");
    press(search, " ");
    assert.equal(press(search, "b", { ctrlKey: true }).defaultPrevented, true, "Ctrl+B works while typing");
    fader.focus();
    press(fader, "]");
    document.body.focus();
    press(document.body, " ");
    row.focus();
    assert.equal(press(row, " ").defaultPrevented, true, "Space on a track row is play/pause");
    press(row, "Enter");
    // A control that stops the key keeps it from the window.
    play.addEventListener("keydown", (e) => e.stopPropagation());
    play.focus();
    press(play, "Escape");
    press(document.body, "Escape");
    assert.deepEqual(done, [["variation", "c"], ["sidebar"], ["variation", "c"], ["play"], ["play"], ["begin"], ["closePane"]]);
  }));
