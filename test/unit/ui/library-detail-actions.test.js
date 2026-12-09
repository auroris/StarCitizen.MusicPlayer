import test from "node:test";
import { signal } from "@preact/signals-core";
import assert from "node:assert/strict";
import { createLibraryDetail } from "../../../src/ui/library/LibraryDetail/actions.ts";
import { createLibrary } from "../../../src/state/library.ts";

const clip = (sourceID) => ({ sourceID, trackID: "0", fPlayAt: 0, fBeginTrimOffset: 0, fEndTrimOffset: 0, fSrcDuration: 2000 });
const seg = (id) => ({ id, durationMs: 2000, tracks: [{ id: id + "-t", clips: [clip("m1")] }] });

// A Library on fakes: the real selection and detail actions, a player and a
// playback that only count what is asked of them.
function library() {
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
  let detail;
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
    impliedFor: () => null,
    openDownload: (options) => calls.download = options,
    onStatus: (text) => calls.status = text,
  });
  return { detail, selection, cues, player, playback, calls, setTick: (r) => (tickResult = r) };
}

test("selecting a version while stopped opens it; the same one is left alone", async () => {
  const { detail, selection, cues } = library();
  selection.choose(cues[0]);
  await detail.selectVariation("a2");
  assert.equal(selection.segment.id, "a2");
  await detail.selectVariation("a2");
  await detail.selectVariation(null);
  assert.equal(selection.segment.id, "a2");
});

test("Export hands the export dialog what plays", () => {
  const { detail, selection, cues, calls } = library();
  selection.choose(cues[0]);
  detail.download();
  assert.equal(calls.download.name, "Cue A - Variation 1");
  assert.equal(calls.download.segment, selection.segment);
});

test("the pump feeds the player, and the panel's frames run only while something moves", () => {
  const { detail, selection, cues, calls, player, setTick } = library();
  selection.choose(cues[0]);
  assert.equal(detail.pump(), false, "nothing plays or glides");
  assert.equal(calls.ticks, 1);
  assert.equal(detail.moving(), false);
  assert.deepEqual(calls.mixes, []);
  // A glide that changes no take only settles; the frame keeps moving.
  player.sync = { ...player.sync, glides: {} };
  assert.equal(detail.pump(), true);
  assert.deepEqual(calls.mixes, []);
  assert.equal(detail.moving(), true);
  delete player.sync.glides;
  // Playing: the meters read the player's peaks.
  setTick({ active: true, loop: false, voice: null });
  assert.equal(detail.pump(), true);
  assert.equal(calls.ticks, 3);
  assert.equal(detail.moving(), true);
  // Stopped: nothing moves, and the meters fall to nothing.
  setTick({ active: false, loop: false, voice: null });
  detail.pump();
  assert.equal(detail.moving(), false);
  assert.equal(detail.peak("left"), 0);
});
