import test from "node:test";
import { effect } from "@preact/signals-core";
import assert from "node:assert/strict";
import { createLibrary } from "../../../src/state/library.ts";
import { emptyVariationFilter } from "../../../src/catalog/variation-state.ts";

const seg = (id, sources) => ({
  id,
  durationMs: 1000,
  tracks: [{ id: id + "-t", clips: sources.map((sourceID) => ({ sourceID, trackID: 0 })) }],
});

class FakeAudio {
  preload = "";
  src = "";
  duration = NaN;
  onerror = null;
  onloadedmetadata = null;
  load(duration) {
    this.duration = duration;
    this.onloadedmetadata();
  }
}

// Cues A (a1, a2), B (b1, sharing a1's recording) and F (a file only).
function setup({ playing = false, audioAvailable = true, implied = {} } = {}) {
  const cues = [
    { id: "A", name: "Cue A", choices: ["a1", "a2"] },
    { id: "B", name: "Cue B", choices: ["b1"] },
    { id: "F", name: "File", choices: [], audio: "f.ogg" },
    { id: "E", name: "Empty", choices: [] },
  ];
  const segments = new Map([
    ["a1", seg("a1", ["s1"])],
    ["a2", seg("a2", ["s2"])],
    ["b1", seg("b1", ["s1"])],
  ]);
  const baseline = { groups: { start: "1" }, parameters: {} };
  const catalog = { cues, nodes: {}, segments, baseline, audioAvailable };
  const log = [];
  const player = {
    sync: { groups: {}, parameters: {} },
    gameSync(next) {
      log.push(["gameSync", next]);
      this.sync = next;
    },
  };
  const audios = [];
  let resolves = 0;
  const playback = {
    running: () => playing,
    stop() {
      log.push(["stop"]);
    },
    play(at) {
      log.push(["play", at]);
      return Promise.resolve();
    },
    setPosition(at) {
      log.push(["position", at]);
    },
    applyMix(changed) {
      log.push(["mix", changed]);
    },
  };
  const selection = createLibrary({
    catalog,
    getPlayer: () => player,
    resolve(id) {
      resolves++;
      return segments.get(id) ?? null;
    },
    impliedFor(id, from) {
      log.push(["implied", id, from]);
      return implied[id] ?? null;
    },
    takes: (base, draft) => ({ base: base?.id ?? null, custom: draft.custom }),
    playback,
    makeAudio() {
      const audio = new FakeAudio();
      audios.push(audio);
      return audio;
    },
    onStatus: (text) => log.push(["status", text]),
  });
  // What the app's effects see: the cue checked in the track list, a segment
  // opened, and changes to the selected cue or segment.
  effect(() => {
    const cue = selection.selectedCue.value;
    if (cue) log.push(["selectCue", cue.id]);
  });
  effect(() => {
    if (selection.segmentNews.value) log.push(["segment"]);
  });
  let first = true;
  effect(() => {
    void [selection.selected, selection.segment, selection.choices];
    if (first) first = false;
    else log.push(["render"]);
  });
  return {
    selection,
    cues,
    segments,
    baseline,
    catalog,
    player,
    playback,
    log,
    audios,
    resolves: () => resolves,
    setPlaying: (p) => (playing = p),
  };
}

test("starts with nothing selected", () => {
  const { selection } = setup();
  assert.equal(selection.selected, undefined);
  assert.equal(selection.segment, undefined);
  assert.deepEqual(selection.choices, []);
  assert.deepEqual(selection.variants, {});
  assert.deepEqual(selection.varFilter, emptyVariationFilter());
  assert.deepEqual(selection.getSharedCues(), []);
  assert.equal(selection.history.canBack(), false);
});

test("choosing a cue opens its first segment from the baseline's implied state", () => {
  const implied = { a1: { groups: { mode: "calm" }, parameters: {} } };
  const { selection, cues, segments, baseline, log } = setup({ implied });
  selection.choose(cues[0]);
  assert.equal(selection.selected, cues[0]);
  assert.equal(selection.segment, segments.get("a1"));
  assert.equal(selection.choices, cues[0].choices);
  assert.equal(selection.metadata, null);
  assert.deepEqual(selection.draft, { levels: {}, takes: {}, mutes: [], master: 0, custom: false });
  assert.deepEqual(selection.variants, { base: "a1", custom: false });
  assert.deepEqual(log, [
    ["stop"],
    ["implied", "a1", baseline],
    ["gameSync", implied.a1],
    ["position", 0],
    ["segment"],
    ["selectCue", "A"],
    ["render"],
    ["status", ""],
  ]);
});

test("a segment the game state already plays leaves the state alone", () => {
  const implied = { a2: { groups: {}, parameters: {} } };
  const { selection, cues, player, log } = setup({ implied });
  selection.choose(cues[0], "a2");
  assert.equal(selection.segment.id, "a2");
  assert.equal(log.some((e) => e[0] === "gameSync"), false);
  // setSegment starts from the player's current state by default.
  log.length = 0;
  selection.setSegment("a1");
  assert.deepEqual(log[0], ["implied", "a1", player.sync]);
});

test("a null id clears the segment", () => {
  const { selection, cues, log } = setup();
  selection.choose(cues[0]);
  log.length = 0;
  selection.setSegment("a2");
  assert.equal(selection.segment.id, "a2");
  assert.equal(log.filter((e) => e[0] === "render").length, 1);
  selection.setSegment(null);
  assert.equal(selection.segment, null);
  assert.equal(log.filter((e) => e[0] === "implied").length, 1, "only for a2");
});

test("drafts belong to a [cue, segment] and survive switching away and back", () => {
  const { selection, cues } = setup();
  selection.choose(cues[0]);
  const a1 = selection.draft;
  a1.custom = true;
  a1.levels.x = -3;
  selection.setSegment("a2");
  assert.notEqual(selection.draft, a1);
  assert.deepEqual(selection.variants, { base: "a2", custom: false });
  selection.choose(cues[1]);
  selection.choose(cues[0]);
  assert.equal(selection.draft, a1);
  assert.deepEqual(selection.variants, { base: "a1", custom: true });
  assert.deepEqual(
    [...selection.drafts.keys()],
    [JSON.stringify(["A", "a1"]), JSON.stringify(["A", "a2"]), JSON.stringify(["B", "b1"])],
  );
});

// Counts each change observed by `read` after the first run.
function track(read) {
  const seen = { count: -1 };
  effect(() => void (read(), seen.count++));
  return seen;
}

test("the first mix edit makes the mix the listener's; a layer's first level is reactive, its next moves are not", () => {
  const { selection, cues, log } = setup();
  selection.choose(cues[0]);
  const mixUpdates = track(() => [selection.draft, selection.variants]);
  log.length = 0;
  selection.mix.level(1, -6);
  assert.equal(selection.draft.custom, true);
  assert.deepEqual(selection.draft.levels, { 1: -6 });
  assert.deepEqual(selection.variants, { base: "a1", custom: true }, "the takes follow the manual mix");
  assert.deepEqual(log, [["mix", true]]);
  assert.equal(mixUpdates.count, 1, "a manual mix, and a level of the listener's, told once");
  selection.mix.level(1, -7);
  selection.mix.level(null, -2);
  assert.equal(selection.draft.master, -2);
  assert.equal(mixUpdates.count, 1, "a fader's moves draw on the frame clock");
  assert.deepEqual(selection.currentMix(), { custom: true, levels: { 1: -7 }, mutes: [], master: -2, solos: [] });
});

test("mute, solo and a take update mix subscribers; a take changes the takes playing", () => {
  const { selection, cues, log } = setup();
  selection.choose(cues[0]);
  const mixUpdates = track(() => [selection.draft, selection.solos, selection.variants]);
  selection.mix.mute(1);
  selection.mix.solo(2);
  log.length = 0;
  selection.mix.take(1, 5);
  assert.deepEqual(selection.draft.mutes, [1]);
  assert.deepEqual([...selection.solos], [2]);
  assert.deepEqual(selection.draft.takes, { 1: 5 });
  assert.deepEqual(log, [["mix", false]], "the takes the fake picks did not change");
  assert.equal(mixUpdates.count, 3);
});

test("releasing a layer's level gives it back to the game, and the mix with it when nothing else is the listener's", () => {
  const { selection, cues } = setup();
  selection.choose(cues[0]);
  selection.mix.level(1, -6);
  selection.mix.mute(2);
  selection.mix.release(1);
  assert.deepEqual(selection.draft.levels, {});
  assert.equal(selection.draft.custom, true, "a mute is still the listener's");
  selection.mix.mute(2);
  selection.mix.release(null);
  assert.equal(selection.draft.custom, false);
});

test("a game state change goes to the player and updates sync; Reset clears the mix and solos too", () => {
  const { selection, cues, player, log } = setup();
  selection.choose(cues[0]);
  const syncUpdates = track(() => selection.sync), mixUpdates = track(() => selection.draft);
  selection.mix.solo(1);
  selection.mix.level(1, -6);
  log.length = 0;
  const next = { groups: { g: 2 }, parameters: {} };
  selection.applyGameSync(next);
  assert.equal(player.sync, next);
  assert.equal(selection.sync, next);
  assert.equal(syncUpdates.count, 1);
  const start = { groups: {}, parameters: {} };
  selection.resetGameState(start);
  assert.equal(player.sync, start);
  assert.equal(selection.draft.custom, false);
  assert.deepEqual(selection.draft.levels, {});
  assert.equal(selection.solos.size, 0);
  assert.equal(syncUpdates.count, 2);
  assert.equal(mixUpdates.count, 3);
});

test("history records cue and version and replays them", () => {
  const { selection, cues } = setup();
  const h = selection.history;
  selection.choose(cues[0]);
  selection.setSegment("a2");
  assert.equal(h.canForward(), false);
  selection.choose(cues[1]);
  selection.navigateHistory(-1);
  assert.equal(selection.selected, cues[0]);
  assert.equal(selection.segment.id, "a2");
  assert.equal(h.canBack(), false);
  assert.equal(h.canForward(), true, "replaying does not record");
  selection.navigateHistory(-1);
  assert.equal(selection.selected, cues[0], "nothing before the first entry");
  selection.navigateHistory(1);
  assert.equal(selection.selected, cues[1]);
  assert.equal(h.canForward(), false);
  selection.navigateHistory(1);
  assert.equal(selection.selected, cues[1], "nothing after the last entry");
});

test("a new choice truncates the forward history", () => {
  const { selection, cues } = setup();
  const h = selection.history;
  selection.choose(cues[0]);
  selection.choose(cues[1]);
  selection.navigateHistory(-1);
  selection.choose(cues[3]);
  assert.equal(h.canForward(), false);
  // Choosing the same cue again updates its entry instead of adding one.
  selection.choose(cues[3]);
  // recordHistory: false leaves the history alone (only setSegment updates the entry).
  selection.choose(cues[0], "a2", { recordHistory: false });
  assert.equal(h.canForward(), false);
  selection.navigateHistory(-1);
  assert.equal(selection.selected, cues[0]);
  assert.equal(h.canBack(), false);
  selection.navigateHistory(1);
  assert.equal(selection.selected, cues[3]);
});

test("history falls back to the first version, and skips a cue that is gone", () => {
  const { selection, cues, catalog } = setup();
  selection.choose(cues[0], "a2");
  selection.choose(cues[1]);
  cues[0].choices = ["a1"];
  selection.navigateHistory(-1);
  assert.equal(selection.segment.id, "a1");
  selection.navigateHistory(1);
  catalog.cues = cues.filter((q) => q.id !== "A");
  selection.navigateHistory(-1);
  assert.equal(selection.selected, cues[1], "the cue is gone: nothing opens");
});

test("shared cues are cached per selection and dropped when it changes", () => {
  const { selection, cues, resolves } = setup();
  selection.choose(cues[0]);
  const groups = selection.getSharedCues();
  assert.deepEqual(groups.map((g) => [g.cue.id, g.versions.map((v) => v.id)]), [["B", ["b1"]]]);
  const calls = resolves();
  assert.equal(selection.getSharedCues(), groups, "cached");
  assert.equal(resolves(), calls);
  selection.setSegment("a1");
  const again = selection.getSharedCues();
  assert.notEqual(again, groups, "a segment change drops the cache");
  assert.deepEqual(again, groups);
  selection.setSegment("a2");
  assert.deepEqual(selection.getSharedCues(), []);
  selection.choose(cues[3]);
  assert.deepEqual(selection.getSharedCues(), [], "no segment, no shared cues");
});

test("choosing a cue resets the view state; a segment change resets the shared search", () => {
  const { selection, cues } = setup();
  selection.choose(cues[0]);
  selection.setSharedQuery("abc");
  selection.expandedShared.add("B");
  Object.assign(selection.varFilter, { query: "q", bank: "b", layers: "2", length: "s", sort: "length" });
  const filter = selection.varFilter;
  selection.setSegment("a2");
  assert.equal(selection.sharedQuery, "");
  assert.equal(selection.expandedShared.size, 0);
  assert.equal(selection.varFilter.query, "q");
  selection.setSharedQuery("x");
  selection.expandedShared.add("B");
  selection.choose(cues[1]);
  assert.equal(selection.sharedQuery, "");
  assert.equal(selection.expandedShared.size, 0);
  assert.equal(selection.varFilter, filter, "the same object, reset in place");
  assert.deepEqual(selection.varFilter, emptyVariationFilter());
});

test("a file-only cue gets its segment once the recording's duration is known", async () => {
  const { selection, cues, segments, audios, log } = setup();
  const file = cues[2];
  selection.choose(file);
  assert.equal(selection.segment, null);
  assert.equal(audios.length, 1);
  const [audio] = audios;
  assert.equal(audio.preload, "metadata");
  assert.equal(audio.src, "/data/f.ogg");
  assert.ok(selection.metadata instanceof Promise);
  log.length = 0;
  audio.load(2);
  assert.equal(await selection.metadata, true);
  const id = "file:f.ogg";
  assert.equal(selection.segment, segments.get(id));
  assert.equal(selection.segment.id, id);
  assert.equal(selection.segment.durationMs, 2000);
  assert.deepEqual(file.choices, [id]);
  assert.equal(selection.choices, file.choices);
  assert.equal(log.at(-1)[0], "render");
});

test("the duration probe is ignored when the selection changed meanwhile", async () => {
  const { selection, cues, segments, audios } = setup();
  selection.choose(cues[2]);
  const pending = selection.metadata;
  selection.choose(cues[0]);
  audios[0].load(2);
  assert.equal(await pending, false);
  assert.equal(segments.has("file:f.ogg"), false);
  assert.deepEqual(cues[2].choices, []);
  assert.equal(selection.segment.id, "a1");
});

test("the duration probe fails on an error or an unknown duration", async () => {
  for (const fail of ["error", "nan"]) {
    const { selection, cues, segments, audios } = setup();
    selection.choose(cues[2]);
    if (fail === "error") audios[0].onerror();
    else audios[0].load(Infinity);
    assert.equal(await selection.metadata, false);
    assert.equal(segments.size, 3);
  }
});

test("no probe without audio, for a cue with a segment, or with no recording", () => {
  for (const [options, cue] of [[{ audioAvailable: false }, 2], [{}, 0], [{}, 3]]) {
    const { selection, cues, audios } = setup(options);
    selection.choose(cues[cue]);
    assert.equal(audios.length, 0);
    assert.equal(selection.metadata, null);
  }
});

test("choosing while playing restarts on the new segment in one batched update", () => {
  const { selection, cues, log } = setup({ playing: true });
  selection.choose(cues[0]);
  assert.equal(log.filter((e) => e[0] === "render").length, 1);
  assert.deepEqual(log.slice(-2), [["status", ""], ["play", 0]]);
  assert.equal(log[0][0], "stop");
  assert.equal(log.some((e) => e[0] === "selectCue" && e[1] === "A"), true, "the track list follows at once");
});

test("choosing a file-only cue while playing plays once the recording loads", () => {
  const { selection, cues, log } = setup({ playing: true });
  selection.choose(cues[2]);
  assert.deepEqual(log.at(-1), ["play", 0]);
});

test("choosing a cue with nothing to play while playing stops and renders", () => {
  const { selection, cues, log } = setup({ playing: true });
  selection.choose(cues[3]);
  assert.deepEqual(log.slice(-2), [["render"], ["status", ""]]);
  assert.equal(log[0][0], "stop");
  assert.equal(log.some((e) => e[0] === "selectCue" && e[1] === "E"), true);
  assert.equal(log.some((e) => e[0] === "play"), false);
});

test("autoPlay false or no audio: choosing while playing just stops", () => {
  for (const [options, choose] of [
    [{ playing: true }, { autoPlay: false }],
    [{ playing: true, audioAvailable: false }, {}],
  ]) {
    const { selection, cues, log } = setup(options);
    selection.choose(cues[0], undefined, choose);
    assert.equal(log[0][0], "stop");
    assert.equal(log.some((e) => e[0] === "play"), false);
    assert.equal(log.filter((e) => e[0] === "render").length, 1, "setSegment renders");
  }
});

test("every piece opened is cued for decoding, where there is audio to decode", () => {
  for (const audioAvailable of [true, false]) {
    const { selection, cues, playback } = setup({ audioAvailable });
    let cued = 0;
    playback.cue = () => cued++;
    selection.choose(cues[0]);
    selection.setSegment("a2");
    selection.choose(cues[3]); // a cue with nothing to play
    assert.equal(cued, audioAvailable ? 2 : 0);
  }
});

test("a file-only cue given its segment shows up in the shared-audio index", async () => {
  const { selection, cues, segments, audios } = setup();
  // G plays the same recording F's file segment will.
  cues.push({ id: "G", name: "Cue G", choices: ["g1"] });
  const g = seg("g1", [0]);
  g.tracks[0].clips[0].audio = "f.ogg";
  segments.set("g1", g);
  selection.choose(cues[0]);
  selection.getSharedCues(); // indexes the cue list before F has a segment
  selection.choose(cues[2]);
  audios[0].load(2);
  assert.equal(await selection.metadata, true);
  selection.choose(cues[4]);
  assert.deepEqual(
    selection.getSharedCues().map((g) => [g.cue.id, g.versions.map((v) => v.id)]),
    [["F", ["file:f.ogg"]]],
  );
});
