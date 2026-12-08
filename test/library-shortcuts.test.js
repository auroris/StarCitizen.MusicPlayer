import test from "node:test";
import assert from "node:assert/strict";
import { libraryKeyAction } from "../public/library-shortcuts.js";

const base = {
  liveMode: false,
  dialogOpen: false,
  typing: false,
  activeTag: "BODY",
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
    ["plain Left does nothing", key("ArrowLeft"), {}, null],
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
    ["Space belongs to a focused button", space(), { activeTag: "BUTTON" }, null],
    ["Space belongs to a focused input", space(), { activeTag: "INPUT" }, null],
    ["Space belongs to a focused summary", space(), { activeTag: "SUMMARY" }, null],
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
    ["[ works on a focused button", key("["), { activeTag: "BUTTON" }, { type: "variation", step: -1 }],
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
  assert.equal(act(space({ defaultPrevented: true }), { activeTag: "OUTPUT" }), null);
  assert.equal(act(key("]", { defaultPrevented: true })), null);
  assert.equal(act(key("b", { ctrlKey: true, defaultPrevented: true })), null);
  assert.deepEqual(act(space(), { activeTag: "OUTPUT" }), { type: "play" });
});
