import test from "node:test";
import assert from "node:assert/strict";
import { memoryStorage } from "../../helpers/memory-storage.js";
import { NO_GAME_STATE, liveViewHandlers, setupMusicLogic } from "../../../src/ui/live/setup.ts";
import { createShell } from "../../../src/state/shell.ts";
import { effect } from "@preact/signals-core";

// A session that records the calls made to it.
function fakeSession(log) {
  return new Proxy({ phase: "setup", sounding: false, logNote: "", route: null, routeStatus: "" }, {
    get(target, name) {
      if (name in target) return target[name];
      if (name === "snapshot") return () => ({ phase: target.phase });
      if (name === "render") return () => (log.push(["render"]), Promise.resolve());
      if (name === "saveLog") return () => "{}";
      return (...args) => (log.push([name, ...args]), name === "remove" ? { label: "X", dropped: 1 } : name === "pause" ? Promise.resolve() : undefined);
    },
  });
}

test("each control of the view calls its session action through act()", async () => {
  const log = [], acted = [], statuses = [], saved = [], dialogs = [];
  const act = (fn) => (...args) => (acted.push(args), fn(...args));
  const c = fakeSession(log);
  const h = liveViewHandlers(c, {
    act,
    onStatus: (t) => statuses.push(t),
    openDownload: (o) => dialogs.push(o),
    downloadBlob: (blob, name) => saved.push(name),
    refresh: () => log.push(["refresh"]),
    openInLibrary: (index) => log.push(["library", index]),
  });
  h.onBegin();
  h.onChoose(1, "x", "soon");
  h.onSeek(0, 2);
  h.onParameter("p", 5, "drag");
  h.onOpenInLibrary(3);
  h.onRemove({ kind: "input" });
  h.onSaveLog();
  await h.onLoadLog({ name: "log.json", text: async () => "[]" });
  h.onTrial("line");
  h.onConsider("p");
  assert.deepEqual(log, [
    ["begin"], ["choose", 1, "x", "soon"], ["seek", 0, 2], ["setParameter", "p", 5, "drag"],
    ["library", 3], ["remove", { kind: "input" }], ["loadLog", "[]"], ["removal", "line"], ["consider", "p"],
  ]);
  assert.equal(acted.length, 8, "trying a removal and considering an audition are not acts");
  assert.deepEqual(statuses, ['Removed "X"; 1 later pick no longer applies', "Loaded log.json"]);
  assert.deepEqual(saved, ["Music Logic log.json"]);
  h.onDownload();
  assert.equal(dialogs[0].name, "Music Logic log");
  await dialogs[0].render();
  assert.deepEqual(log.slice(-2), [["render"], ["refresh"]]);
});

function setup({ names = { 1: "One" } } = {}) {
  const log = [], views = [], modes = [], opened = [];
  let media = 0;
  const player = { settings: names ? { names } : {}, sync: { groups: {}, parameters: {} }, audio: "store" };
  const winListeners = new Map(), docListeners = new Map();
  const win = {
    localStorage: memoryStorage(),
    addEventListener(type, fn) { winListeners.set(type, fn); },
    removeEventListener(type, fn) { if (winListeners.get(type) === fn) winListeners.delete(type); },
  };
  const doc = {
    hidden: false,
    addEventListener(type, fn) { docListeners.set(type, fn); },
    removeEventListener(type, fn) { if (docListeners.get(type) === fn) docListeners.delete(type); },
  };
  const catalog = {
    cues: [{ id: "A", name: "Cue A", choices: [101] }],
    events: [], media: {}, nodes: {}, segments: new Map(), audioAvailable: true,
  };
  const playback = { cue: () => log.push(["cue"]), rest: () => log.push(["rest"]) };
  // The header's view switch shows what the shell store says.
  const shell = createShell();
  let first = true;
  effect(() => {
    const on = shell.liveShown.value;
    if (first) first = false;
    else modes.push(on ? "live" : "library");
  });
  let session;
  const logic = setupMusicLogic({
    catalog,
    getPlayer: () => player,
    catalogKey: "LIVE/1",
    gameVersion: "LIVE / 1",
    shell,
    playback,
    selection: { segment: { id: 101 } },
    openInLibrary: (...args) => opened.push(args),
    onStatus() {},
    openDownload() {},
    updateMediaSession: () => media++,
    win,
    doc,
    view: (ui) => views.push(ui),
    make: {
      Player: class { constructor(...args) { this.args = args; } },
      MusicHost: class { constructor(options) { this.options = options; } },
      MusicSession: class {
        constructor(options) {
          session = fakeSession(log);
          session.options = options;
          return session;
        }
      },
    },
    // Each publish of the session's structure.
    controllerOptions: { setInterval: () => 1, clearInterval() { log.push(["clearInterval"]); }, setTimeout: () => 0, clearTimeout() {}, describe: (s) => (log.push(["publish"]), { phase: s.phase, entries: [] }) },
  });
  return { logic, log, views, modes, opened, win, winListeners, docListeners, player, session: () => session, media: () => media };
}

test("without game state data Music Logic says so instead of mounting", () =>
  (() => {
    const { logic, views } = setup({ names: null });
    assert.deepEqual(views, [null], "the view says it needs game state");
    assert.ok(NO_GAME_STATE.includes("game state"));
    assert.deepEqual(logic.live, {});
    logic.setMode(true);
    logic.refresh();
    assert.equal(logic.pump(), false);
    assert.equal(logic.frame(), false);
  })());

test("Music Logic mounts at once on a player of its own and publishes only while shown", () =>
  (() => {
    const { logic, views, modes, log, win, player, media } = setup();
    const publishes = () => log.filter((e) => e[0] === "publish").length;
    assert.equal(views.length, 1);
    assert.equal(views[0].live.structure.field("phase").value, "setup", "drawn from the session as it stands");
    assert.deepEqual(logic.live.player.args, [{}, {}, "store", "live"], "on the Library player's store, claiming as its own owner");
    assert.equal(logic.live.player.settings, player.settings);
    assert.equal(win.scMusic.session, logic.live.session);
    assert.equal(win.scMusic.player, player);
    const before = publishes();
    logic.refresh();
    assert.equal(publishes(), before, "the Library is shown");
    logic.setMode(true);
    assert.deepEqual(modes, ["live"]);
    assert.ok(log.some((e) => e[0] === "rest"), "Library playback stops");
    const shown = publishes();
    assert.ok(shown > before && media() > 0);
    assert.equal(logic.pump(), false, "silent: the pump leaves it alone");
    logic.live.session.sounding = true;
    const mediaBefore = media();
    assert.equal(logic.pump(), true, "sounding: the session moves on");
    assert.ok(media() > mediaBefore, "and the OS controls follow");
    assert.equal(publishes(), shown + 1, "and its structure is published");
    assert.equal(logic.frame(), true, "the frame clock keeps going while it sounds");
    assert.equal(logic.isLive(), true);
  })());

test("a log entry opens in the Library with its game state; Play in Music Logic starts there", async () =>
  (async () => {
    const { logic, views, modes, opened, log } = setup();
    const session = logic.live.session;
    session.libraryPiece = (index) => ({ segmentId: 101, sync: { index } });
    logic.setMode(true);
    views[0].handlers.onOpenInLibrary(2);
    assert.deepEqual(modes, ["live", "library"]);
    assert.deepEqual(opened, [[{ id: "A", name: "Cue A", choices: [101] }, 101, { index: 2 }]]);
    assert.ok(log.some((e) => e[0] === "cue"), "back in the Library the opening is cued");
    session.libraryStart = (id) => ({ id });
    await logic.live.playFromLibrary();
    assert.equal(logic.isLive(), true);
    const begin = log.find((e) => e[0] === "begin");
    assert.equal(begin[1].id, 101);
    assert.deepEqual(begin[1].sync, { groups: {}, parameters: {} }, "with the Library's game state");
  })());

test("dispose removes window/document listeners, clears the autosave timer, and stops effects", () => {
  const { logic, log, winListeners, docListeners } = setup();
  assert.equal(winListeners.has("pagehide"), true);
  assert.equal(docListeners.has("visibilitychange"), true);
  logic.dispose();
  assert.equal(winListeners.size, 0);
  assert.equal(docListeners.size, 0);
  assert.ok(log.some((e) => e[0] === "clearInterval"));
});
