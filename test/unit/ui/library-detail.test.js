import test from "node:test";
import { signal } from "@preact/signals-core";
import assert from "node:assert/strict";
import { withFakeDom } from "../../helpers/fake-dom.js";
import { memoryStorage } from "../../helpers/memory-storage.js";
import { prefs } from "../../../src/state/prefs.ts";
import { createLibraryDetail } from "../../../src/ui/library/detail.ts";
import { createLibrary } from "../../../src/state/library.ts";
import { createPanes } from "../../../src/state/panes.ts";
import { variationDescriber } from "../../../src/catalog/variation-state.ts";

const clip = (sourceID) => ({ sourceID, trackID: "0", fPlayAt: 0, fBeginTrimOffset: 0, fEndTrimOffset: 0, fSrcDuration: 2000 });
const seg = (id) => ({ id, durationMs: 2000, tracks: [{ id: id + "-t", clips: [clip("m1")] }] });

// A Library on fakes: the real selection and detail panel, a player and a
// playback that only count what is asked of them.
function library({ paneOpen = false } = {}) {
  for (const id of ["workspace", "detail"]) {
    const node = document.createElement("div");
    node.id = id;
    document.body.append(node);
  }
  const cues = [{ id: "A", name: "Cue A", choices: ["a1", "a2"], locations: new Set() }];
  const segments = new Map([["a1", seg("a1")], ["a2", seg("a2")]]);
  const catalog = {
    cues, segments, nodes: {}, media: { m1: { audio: "a.wav", durationSeconds: 2 } },
    baseline: { groups: {}, parameters: {} }, audioAvailable: true,
  };
  const calls = { resolves: 0, ticks: 0, mixes: [], seeks: [], gameSync: [] };
  const player = {
    sync: { groups: {}, parameters: {} },
    settings: {},
    ctx: null,
    current: null,
    layerDb: () => -6,
    gameSync(next) {
      calls.gameSync.push(next);
      this.sync = next;
    },
  };
  let tickResult = { active: false, loop: false, voice: null };
  const playback = {
    position: () => 0, duration: () => 2, elapsed: () => 0, playhead: () => 1,
    running: () => false, auditioning: () => false, looping: () => false, playing: () => false,
    busy: () => false, storedPosition: () => 0, news: signal(0),
    stop() {}, toggle() {}, listen() {}, loop() {}, setPosition() {}, settleGlides() {},
    seek: (s) => calls.seeks.push(s),
    applyMix: (changed) => calls.mixes.push(changed),
    tick: () => (calls.ticks++, tickResult),
  };
  const resolve = (id) => (calls.resolves++, segments.get(id) ?? null);
  const panes = createPanes(prefs(memoryStorage()));
  if (paneOpen) panes.toggle("cue");
  let detail;
  const describer = variationDescriber();
  const selection = createLibrary({
    catalog,
    getPlayer: () => player,
    resolve,
    impliedFor: () => null,
    takes: () => ({}),
    playback,
    onStatus() {},
  });
  detail = createLibraryDetail({
    catalog,
    getPlayer: () => player,
    selection,
    playback,
    panes,
    impliedFor: () => null,
    takes: () => ({}),
    describe: () => describer(selection.choices, { resolve, nodes: catalog.nodes, media: catalog.media }),
    openDownload: (options) => calls.download = options,
    onStatus: (text) => calls.status = text,
  });
  detail.mount();
  return { detail, selection, cues, player, playback, panes, calls, setTick: (r) => (tickResult = r) };
}

test("with nothing selected the detail panel is empty", () =>
  withFakeDom(() => {
    const { detail, calls } = library();
    document.querySelector("#detail").append(document.createElement("p"));
    detail.render();
    assert.equal(document.querySelector("#detail").children.length, 0);
  }));

test("a selection renders transport, version bar, game state, desk and timeline", () =>
  withFakeDom(() => {
    const { selection, cues, calls } = library();
    selection.choose(cues[0]);
    const panel = document.querySelector("#detail");
    assert.ok(panel.querySelector(".var-panel"));
    assert.ok(panel.querySelector(".mix-desk"));
    assert.ok(panel.querySelector(".timeline-section"));
    assert.equal(panel.querySelector(".mix-desk").children.length, 2, "one layer and the master");
  }));

test("renders of the same cue describe its versions once", () =>
  withFakeDom(() => {
    const { detail, selection, cues, calls } = library({ paneOpen: true });
    selection.choose(cues[0]);
    const resolves = calls.resolves;
    detail.render();
    detail.render();
    assert.equal(calls.resolves, resolves, "no version is resolved again");
  }));

test("the version bar opens and closes the Versions pane", () =>
  withFakeDom(async () => {
    const { selection, cues, panes } = library();
    selection.choose(cues[0]);
    const button = () => document.querySelector("#detail .var-pane-btn");
    assert.equal(button().getAttribute("aria-expanded"), "false");
    await button().click();
    assert.deepEqual([panes.open, panes.tab], [true, "cue"]);
    assert.equal(button().getAttribute("aria-expanded"), "true");
    await button().click();
    assert.equal(panes.open, false);
  }));

test("selecting a version while stopped opens it; the same one is left alone", async () =>
  withFakeDom(async () => {
    const { detail, selection, cues } = library();
    selection.choose(cues[0]);
    await detail.selectVariation("a2");
    assert.equal(selection.segment.id, "a2");
    await detail.selectVariation("a2");
    await detail.selectVariation(null);
    assert.equal(selection.segment.id, "a2");
  }));

test("the export button hands the export dialog what plays", () =>
  withFakeDom(async () => {
    const { selection, cues, calls } = library();
    selection.choose(cues[0]);
    const button = document.querySelector("#detail").findAll((n) => n.tagName === "BUTTON" && n.textContent === "↓ Export track")[0];
    await button.click();
    assert.equal(calls.download.name, "Cue A - Variation 1");
    assert.equal(calls.download.segment, selection.segment);
  }));

test("the pump feeds the player and the frame draws only while something moves", () =>
  withFakeDom(() => {
    const { detail, selection, cues, calls, player, setTick } = library();
    selection.choose(cues[0]);
    assert.equal(detail.pump(), false, "nothing plays or glides");
    assert.equal(calls.ticks, 1);
    assert.equal(detail.frame(), false);
    assert.deepEqual(calls.mixes, []);
    // A glide that changes no take only settles; the frame keeps moving.
    player.sync = { ...player.sync, glides: {} };
    assert.equal(detail.pump(), true);
    assert.deepEqual(calls.mixes, []);
    assert.equal(detail.frame(), true);
    delete player.sync.glides;
    // Playing: the meters read the player's peaks.
    setTick({ active: true, loop: false, voice: null });
    assert.equal(detail.pump(), true);
    assert.equal(calls.ticks, 3);
    assert.equal(detail.frame(), true);
    // Stopped: one more frame draws the end, then nothing moves.
    setTick({ active: false, loop: false, voice: null });
    detail.pump();
    assert.equal(detail.frame(), false);
  }));
