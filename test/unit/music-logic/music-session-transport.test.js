import test from "node:test";
import assert from "node:assert/strict";
import { MusicSession } from "../../../src/music-logic/session/session.ts";
import { REVISION, fromSeconds as S, toSeconds } from "../../../src/music-logic/engine/engine.ts";
import { world } from "../../helpers/music-fixtures.js";
import { FakeHost } from "../../helpers/music-session-host.js";
import { finishWorld, game, ids, logged, loopWorld, near, setup, voicesOf } from "../../helpers/music-session-setup.js";

// ── Previews ─────────────────────────────────────────────────────────────

test("the preview follows inputs and options and matches the random handoff", async () => {
  const { c, run } = await setup(null, { label: (id) => id });
  run(1.5);
  const preview = () => c.snapshot().nextTrackName;
  assert.equal(preview(), "PA · Part 2 of 2");
  c.choose(0, "G=B");
  assert.equal(preview(), "PB · Part 1");
  c.choose(0, "continue");
  assert.equal(preview(), "PB · Part 1", "Continue keeps the inputs as they are");
  c.setCondition("G", "A");
  assert.equal(preview(), "PA · Part 2 of 2");
  c.choose(0, "G=R/r3");
  const expected = preview();
  assert.match(expected, /^PR · Part /);
  const before = c.saveLog();
  for (let i = 0; i < 10; i++) assert.equal(preview(), expected);
  assert.equal(c.saveLog(), before, "previews change nothing");
  run(10);
  assert.equal(c.snapshot().current.name, expected);
});

test("Finish hides the preview and Continue previews the same name", async () => {
  const { c, run } = await setup(null, loopWorld());
  run(1);
  c.choose(0, "finish");
  assert.equal(c.snapshot().nextTrackName, null);
  c.choose(0, "continue");
  const expected = c.snapshot().current.name;
  assert.equal(c.snapshot().nextTrackName, expected);
  run(7);
  assert.equal(c.snapshot().current.index, 1);
  assert.equal(c.snapshot().current.name, expected);
});

test("what the music goes on to is handed to the host to decode ahead", async () => {
  const { c, host, run } = await setup();
  run(1);
  assert.ok(c.snapshot().nextTrackName, "a next track is predicted");
  assert.deepEqual(host.prewarms.at(-1).map((i) => i.segment), ["a2"], "its pieces, and no other option's");
  run(7.4);
  assert.ok(host.wanted.has("a2"), "what comes next is wanted before it is committed");
});

test("pointing at auditions gets their audio ready until the options change", async () => {
  const { c, host, run } = await setup();
  run(1);
  const options = c.entries[0].options.filter((o) => c.entries[0].choices.get(o.id)?.target);
  const [first, second] = options;
  c.consider({ index: 0, id: first.id, when: "soon" });
  const one = host.hovers.at(-1).map((i) => i.segment);
  assert.ok(one.length >= 1, "what the audition would play: " + one);
  c.consider({ index: 0, id: second.id, when: "soon" });
  const both = host.hovers.at(-1).map((i) => i.segment);
  assert.ok(one.every((id) => both.includes(id)) && both.length > one.length, "the newest first, the earlier kept: " + both);
  assert.equal(new Set(both).size, both.length, "each piece once");
  c.consider(null);
  assert.deepEqual(host.hovers.at(-1), [], "the window closed");
  c.consider({ index: 0, id: first.id, when: "soon" });
  c.choose(0, first.id, "soon");
  run(1.2);
  assert.deepEqual(host.hovers.at(-1), [], "a pick changes what comes next: the old guesses go");
});

// ── Finish ───────────────────────────────────────────────────────────────

for (const paused of [false, true]) {
  test(`a game input that moves the music replaces a picked Finish while ${paused ? "paused" : "playing"}`, async () => {
    const { c, run } = await setup(null, loopWorld());
    run(1);
    c.choose(0, "finish");
    run(3);
    if (paused) await c.pause();
    // One that only changes the mix leaves the Finish alone.
    c.setCondition("unused", "changed");
    c.setParameter("intensity", 8);
    assert.equal(c.snapshot().entries[0].selected, "finish");
    c.setCondition("G", "B");
    assert.equal(c.snapshot().entries[0].selected, "continue");
    if (paused) {
      assert.equal(c.phase, "paused");
      await c.playPause();
    }
    run(11);
    assert.equal(c.finishing, null);
    assert.deepEqual(ids(c), ["g1", "b1"]);
  });
}

test("switching from Finish to Continue during the outro starts the next piece cleanly", async () => {
  const { c, host, run } = await setup(null, finishWorld());
  run(1);
  c.choose(0, "finish");
  run(6.5);
  c.choose(0, "continue");
  run(7);
  assert.deepEqual(ids(c), ["f1", "f2"]);
  const [f2] = voicesOf(host, "f2");
  near(f2.offset, 0, "starts from the beginning rather than clipping");
  near(f2.start, 6.55, "starts promptly after picking Continue");
  assert.equal(voicesOf(host, "f1").length, 1, "the outro is not played twice");
});

test("a finish in the previous log cannot restart a manually stopped entry", async () => {
  const { c, run } = await setup(null, loopWorld());
  run(1);
  c.choose(0, "finish");
  run(12);
  assert.equal(c.phase, "stopped");
  c.reset();
  await c.begin();
  run(13);
  c.stop();
  c.choose(0, "continue");
  assert.equal(c.snapshot().entries[0].selected, "continue");
  assert.equal(c.phase, "stopped");
});

test("finish sits right after Continue, only where there is an outro, and Continue stays the default while the playlist leads elsewhere", async () => {
  const { c, run } = await setup(null, finishWorld());
  run(1);
  let e = c.snapshot().entries[0];
  assert.deepEqual(e.options.slice(0, 2).map((o) => o.id), ["continue", "finish"]);
  assert.equal(e.options[0].label, "Continue · Part 2 of 2");
  assert.equal(e.selected, "continue", "the game's next piece wins");
  assert.equal(e.isDefault, true);
  run(6.3);
  assert.deepEqual(ids(c), ["f1", "f2"], "untouched: on at the exit cue");
  e = c.snapshot().entries[1];
  assert.ok(!e.options.some((o) => o.id === "finish"), "f2 exits at its end");
  assert.equal(e.selected, "continue");
});

test("Continue is the default even where the playlist plays the piece again", async () => {
  const { c, run } = await setup(null, loopWorld());
  run(1);
  const e = c.snapshot().entries[0];
  assert.deepEqual(e.options.slice(0, 2).map((o) => o.label), ["Continue", "Finish"]);
  assert.equal(e.selected, "continue");
  assert.equal(e.isDefault, true);
  run(13);
  assert.equal(c.phase, "playing", "the music system goes on as it would");
  assert.deepEqual(ids(c), ["g1", "g1", "g1"]);
});

test("Finish plays a looping piece's outro out and stops", async () => {
  const { c, host, run } = await setup(null, loopWorld());
  run(1);
  c.choose(0, "finish");
  run(9.5);
  assert.equal(c.snapshot().phase, "playing", "still in the outro");
  assert.equal(voicesOf(host, "g1").length, 1, "nothing follows");
  const [g1] = voicesOf(host, "g1");
  assert.ok(!g1.points.some(([, v]) => v === 0), "not cut at the exit");
  assert.ok(c.timeline.time <= S(6.05), "the simulation stops at the exit cue");
  run(10.3);
  const s = c.snapshot();
  assert.equal(s.phase, "stopped");
  near(s.entries[0].position, 10, "at its end");
  assert.ok(!s.entries[0].history.some(line => /^(Fade out over|Stop playback)/.test(line.text)));
  assert.equal(c.finishedAt, 0);
  assert.ok(host.voices.every((v) => host.ended.includes(v)));
  // Play replays the finished entry, as after any stop.
  await c.playPause();
  near(voicesOf(host, "g1").at(-1).offset, 0, "from the start");
  assert.equal(c.entries.length, 1);
});

test("repeating Finish during playback preserves undo, then replays the finished piece", async () => {
  const { c, host, run } = await setup(null, loopWorld());
  run(1);
  c.choose(0, "finish");
  const undoCount = c.undos.length;
  c.choose(0, "finish");
  assert.equal(c.undos.length, undoCount);
  run(10.3);
  await c.choose(0, "finish");
  assert.equal(c.phase, "playing");
  near(voicesOf(host, "g1").at(-1).offset, 0, "from the start");
});

test("after a finish, Continue goes on from the exit cue and another option applies there", async () => {
  const { c, host, run } = await setup(null, loopWorld());
  run(1);
  c.choose(0, "finish");
  run(12);
  assert.equal(c.snapshot().phase, "stopped");
  const resumes = host.calls.resume;
  await c.choose(0, "continue");
  assert.equal(host.calls.resume, resumes + 1);
  assert.equal(c.snapshot().phase, "playing");
  run(12.2);
  assert.deepEqual(ids(c), ["g1", "g1"]);
  const voices = voicesOf(host, "g1");
  assert.equal(voices.length, 2, "the finished one is not replayed");
  near(voices[1].start, 12.05, "straight away");
  near(voices[1].offset, 0, "from its start");
  const s = c.snapshot();
  near(s.entries[0].position, 10, "the finished entry stays played out");
  assert.deepEqual(s.entries.map((e) => e.state), ["past", "current"]);
  near(c.records()[1].at, 6, "the download follows the simulation: the next piece at the exit cue");
  const two = await setup(null, loopWorld());
  two.run(1);
  two.c.choose(0, "finish");
  two.run(12);
  await two.c.choose(0, "G=B");
  two.run(14.5);
  assert.deepEqual(ids(two.c), ["g1", "g1", "b1"], "the option moves the music by its rule");
});

test("a finish stored in the log ends playback again when replayed", async () => {
  const { c, host, run } = await setup(null, finishWorld());
  run(2);
  assert.equal(c.snapshot().entries[0].selected, "continue");
  c.choose(0, "finish");
  run(11);
  assert.equal(c.snapshot().phase, "stopped");
  c.seek(0, 0);
  await c.playPause();
  run(23);
  assert.equal(c.snapshot().phase, "stopped");
  assert.deepEqual(ids(c), ["f1"]);
  assert.equal(voicesOf(host, "f1").length, 2);
  assert.equal(voicesOf(host, "f2").length, 0);
  await c.render();
  const [last] = host.renders[0].voices.filter((v) => v.segment === "f1");
  near(toSeconds(last.stopAt - last.origin), 10, "the download plays the outro out");
  assert.ok(!host.renders[0].voices.some((v) => v.segment === "f2"));
});

// g1 as another build's music data has it: its entry or exit cue elsewhere.
const cue = (which, ms) => (w) => {
  w.segments.get("g1").markers.AkMusicMarkerWwise[which === "entry" ? 0 : 1].fPosition = String(ms);
};
const selected = (c) => c.snapshot().entries.map((e) => e.selected);

test("a log ending in Finish reopens without a next track, under music data with an earlier exit cue too", async () => {
  const { c, run } = await setup(null, loopWorld());
  run(1);
  c.choose(0, "finish");
  run(2);
  c.choose(0, "continue");
  run(3);
  c.choose(0, "finish");
  run(12);
  assert.equal(c.phase, "stopped");
  assert.equal(c.head, S(6.05), "the log ends at the exit cue");
  const saved = c.saveLog();
  assert.deepEqual(JSON.parse(saved).marks.map((m) => [m.entry, m.id]), [[0, "finish"], [0, "continue"], [0, "finish"]]);
  // Under the other data the exit cue (5 s into the piece) comes before the saved end of the log.
  for (const [exit, tweak] of [[6, null], [5, cue("exit", 5000)]]) {
    const other = await setup(tweak, loopWorld());
    other.c.loadLog(saved);
    assert.deepEqual(ids(other.c), ["g1"], "nothing follows the Finish, exit cue at " + exit + " s");
    assert.deepEqual(selected(other.c), ["finish"]);
    assert.equal(other.c.head, S(exit + 0.05), "the log ends at this data's exit cue");
    assert.equal(other.c.snapshot().nextTrackName, null);
    // The log as reopened is a log like any other: saved, opened and played.
    const again = other.c.saveLog();
    other.c.loadLog(again);
    assert.equal(other.c.saveLog(), again);
    await other.c.playPause();
    other.run(other.at() + 12);
    assert.equal(other.c.phase, "stopped", "played again, it finishes again");
    assert.deepEqual(ids(other.c), ["g1"]);
  }
});

test("a log whose last pick is Continue reopens with the next track", async () => {
  const { c, run } = await setup(null, loopWorld());
  run(1);
  c.choose(0, "finish");
  run(2);
  c.choose(0, "continue");
  run(7);
  assert.deepEqual(ids(c), ["g1", "g1"]);
  const saved = c.saveLog();
  assert.deepEqual(JSON.parse(saved).marks.map((m) => m.id), ["finish", "continue"]);
  for (const tweak of [null, cue("exit", 5000)]) {
    const other = await setup(tweak, loopWorld());
    other.c.loadLog(saved);
    assert.deepEqual(ids(other.c), ["g1", "g1"]);
    assert.deepEqual(selected(other.c), ["continue", "continue"]);
    assert.equal(other.c.head, c.head, "the whole log, to its saved end");
  }
});

test("a log keeps the game version it was recorded with, and one from another version loads with a note", async () => {
  const { c, run } = await setup(null, { gameVersion: "LIVE / 4.10" });
  run(2);
  assert.equal(c.logNote, "");
  const saved = c.saveLog();
  assert.equal(JSON.parse(saved).gameVersion, "LIVE / 4.10");
  c.loadLog(saved);
  assert.equal(c.logNote, "", "its own version: nothing to say");

  const other = await setup(null, { gameVersion: "PTU / 5.0" });
  other.c.loadLog(saved);
  assert.deepEqual(ids(other.c), ids(c), "loaded all the same");
  assert.equal(other.c.logNote, "for other game version LIVE / 4.10");
  // Carried on with here and saved again, it is still the log recorded there.
  await other.c.playPause();
  other.run(other.at() + 1);
  other.c.setCondition("G", "B");
  assert.equal(JSON.parse(other.c.saveLog()).gameVersion, "LIVE / 4.10");
  other.c.undo();
  assert.equal(other.c.logNote, "for other game version LIVE / 4.10", "through undo too");
  other.c.reset();
  assert.equal(other.c.logNote, "");
  await other.c.begin();
  assert.equal(JSON.parse(other.c.saveLog()).gameVersion, "PTU / 5.0", "a new log is this version's");

  // Logs saved before the version was written, and sessions that know none.
  const old = JSON.parse(saved);
  delete old.gameVersion;
  other.c.loadLog(JSON.stringify(old));
  assert.equal(other.c.logNote, "");
  assert.ok(!("gameVersion" in JSON.parse(other.c.saveLog())), "unknown stays unknown");
  const plain = await setup();
  assert.ok(!("gameVersion" in JSON.parse(plain.c.saveLog())));
  plain.c.loadLog(saved);
  assert.equal(plain.c.logNote, "");
});

test("a log names the engine rules it was recorded by, and one recorded by others loads with a note", async () => {
  const { c, run } = await setup(null, { gameVersion: "PTU / 5.0" });
  run(2);
  const saved = JSON.parse(c.saveLog());
  assert.equal(saved.engine, REVISION);
  const old = { ...saved };
  delete old.engine;
  c.loadLog(JSON.stringify(old));
  assert.equal(c.logNote, "for other engine rules", "a log from before the rules were named");
  assert.ok(!("engine" in JSON.parse(c.saveLog())), "unknown stays unknown");
  c.setCondition("G", "B");
  c.undo();
  assert.equal(c.logNote, "for other engine rules", "through undo too");
  c.loadLog(JSON.stringify({ ...old, gameVersion: "LIVE / 4.10" }));
  assert.equal(c.logNote, "for other game version LIVE / 4.10 and engine rules");
  c.loadLog(JSON.stringify({ ...saved, engine: REVISION + 1 }));
  assert.equal(c.logNote, "for other engine rules", "newer rules too");
  assert.equal(JSON.parse(c.saveLog()).engine, REVISION + 1);
  c.loadLog(JSON.stringify(saved));
  assert.equal(c.logNote, "");
  c.reset();
  await c.begin();
  assert.equal(JSON.parse(c.saveLog()).engine, REVISION, "a new log is these rules'");
});

test("a saved log that went on past a Finish, with something logged later, reopens whole", async () => {
  const { c, run } = await setup(null, loopWorld());
  run(1);
  c.choose(0, "finish");
  run(12);
  // As earlier versions wrote it after a seek into the outro: the next piece
  // entered at the exit cue (6 s), and an input changed during it.
  const data = JSON.parse(c.saveLog());
  data.commands.push({ type: "setGameSync", groups: {}, parameters: { intensity: 5 }, by: "input", input: ["intensity"], at: S(7) });
  data.head = S(8);
  c.loadLog(JSON.stringify(data));
  assert.deepEqual(ids(c), ["g1", "g1"]);
  assert.deepEqual(selected(c), ["finish", "continue"]);
  assert.equal(c.head, S(8));
  assert.equal(c.sync.parameters.intensity, undefined, "paused at the start of the log");
  c.seek(1, 1.5);
  assert.equal(c.sync.parameters.intensity, 5);
});

test("seeking into a finished piece's outro leaves the log ending at the Finish", async () => {
  const { c, host, run, at } = await setup(null, loopWorld());
  run(1);
  c.choose(0, "finish");
  run(12);
  assert.equal(c.phase, "stopped");
  c.seek(0, 8);
  assert.deepEqual(ids(c), ["g1"], "no next piece is logged");
  assert.equal(c.head, S(6.05));
  near(c.snapshot().current.position, 6, "the playhead stands at the exit cue");
  await c.playPause();
  run(at() + 5);
  assert.equal(c.phase, "stopped", "the outro plays out again");
  assert.deepEqual(ids(c), ["g1"]);
  assert.equal(voicesOf(host, "g1").length, 2);
  assert.equal(c.finishedAt, 0);
});

test("a log ending at a Finish's exit cue stands finished however the session got there", async () => {
  const { c, host, run } = await setup(null, loopWorld());
  run(1);
  c.choose(0, "finish");
  run(12);
  const finished = (how) => {
    const s = c.snapshot();
    assert.equal(c.phase, "stopped", how);
    assert.equal(c.finishedAt, 0, how);
    assert.equal(s.nextTrackName, null, how);
    assert.deepEqual(s.entries.map((e) => e.state), ["current"], how);
    near(s.entries[0].position, 10, how + ": at its end");
  };
  finished("played out");
  // A game input that moves the music takes the Finish's place: the log goes on.
  c.setCondition("G", "B");
  assert.equal(c.finishedAt, null);
  c.undo();
  finished("undone");
  c.redo();
  assert.equal(c.finishedAt, null, "redone, the log goes on again");
  c.undo();
  finished("undone again");
  // Reopened and put where the playhead was, as a reload does (live-autosave.js).
  const { index, seconds } = c.at();
  c.loadLog(c.saveLog());
  assert.equal(c.finishedAt, null, "a log is opened at its start");
  c.seek(index, seconds);
  finished("reopened");
  // As after any finish, Continue goes on from the exit cue at once.
  await c.choose(0, "continue");
  assert.equal(c.phase, "playing");
  run(13.2);
  assert.deepEqual(ids(c), ["g1", "g1"]);
  assert.equal(voicesOf(host, "g1").length, 2, "the finished piece is not played again");
});

test("the download of a log ending in Finish stops there however the log got here", async () => {
  // The repeat's lead-in starts before the exit cue: committed by the end of the log.
  const { c, host, run } = await setup(cue("entry", 500), loopWorld());
  run(1);
  c.choose(0, "finish");
  run(13);
  assert.equal(c.phase, "stopped");
  await c.render();
  const expected = host.renders.at(-1);
  assert.deepEqual(expected.voices.map((v) => v.segment), ["g1"]);
  near(toSeconds(expected.voices[0].stopAt - expected.voices[0].origin), 10, "played out");
  c.stop();
  await c.render();
  assert.deepEqual(host.renders.at(-1), expected, "after a stop");
  c.loadLog(c.saveLog());
  await c.render();
  assert.deepEqual(host.renders.at(-1), expected, "saved and reopened");
});

test("stop clears finish state so picking afterwards does not continue", async () => {
  const { c, run } = await setup((w) => {
    w.segments.get("a1").durationMs = 15000;
    w.nodes.PA.pPlayList = {
      AkMusicRanSeqPlaylistItem: {
        SegmentID: 0,
        NumChildren: 1,
        eRSType: { label: "ContinuousSequence" },
        Loop: 0,
        pPlayList: { AkMusicRanSeqPlaylistItem: { SegmentID: "a1", NumChildren: 0, Loop: 1 } },
      },
    };
  });
  run(1);
  c.choose(0, "finish");
  run(16);
  assert.equal(c.phase, "stopped");
  assert.equal(c.finishedAt, 0);
  c.stop();
  assert.equal(c.finishedAt, null);
  c.choose(0, "continue");
  assert.equal(c.entries.length, 1);
  assert.equal(c.phase, "stopped");
});

test("a music lane with nothing left to play and no game timers stops playback with the log kept", async () => {
  const { c, run } = await setup((w) => {
    w.nodes.START.actions = ["p1", "s1"];
    w.nodes.PA.pPlayList[0].AkMusicRanSeqPlaylistItem.Loop = 1;
  });
  run(28);
  assert.equal(c.phase, "playing", "the last piece still sounds");
  run(30);
  assert.equal(c.phase, "stopped");
  assert.deepEqual(ids(c), ["a1", "a2"]);
  assert.ok(logged(c, /Nothing more to play/));
  const kept = await setup((w) => (w.nodes.PA.pPlayList[0].AkMusicRanSeqPlaylistItem.Loop = 1));
  kept.run(40);
  assert.equal(kept.c.phase, "playing", "logic timers still run: silence plays on");
});

// ── Timeline, transport, save and load ───────────────────────────────────

test("the whole log is one timeline: its position, entry starts and seeking by it", async () => {
  const { c, run } = await setup();
  const about = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.11, msg + ": " + a + " vs " + b);
  run(3.2);
  game(c, "G", "B");
  run(6);
  c.choose(1, "G=C");
  run(14);
  assert.deepEqual(ids(c), ["a1", "b1", "c1"]);
  const whole = c.snapshot().timeline;
  about(whole.position, 13.95, "position on the log");
  about(whole.duration, 20.5, "ends at the last piece's exit");
  about(whole.marks[0], 5, "b1 starts");
  about(whole.marks[1], 13, "c1 starts");
  c.seekLog(6);
  run(14.3);
  const back = c.snapshot();
  assert.equal(back.current.index, 1);
  assert.ok(Math.abs(back.current.position - 1.2) < 0.2, "1 s into b1");
  assert.deepEqual(ids(c), ["a1", "b1", "c1"], "the log is kept");
  assert.ok(Math.abs(back.timeline.position - 6.2) < 0.2);
});

test("concurrent begin calls while activating only start once", async () => {
  let release;
  const host = new FakeHost();
  host.activate = () => new Promise((resolve) => (release = resolve));
  const c = new MusicSession({ host, ...world(), events: [{ id: "START", name: "Play_Global_Music" }], random: () => 0 });
  const first = c.begin();
  const second = c.begin();
  release();
  await Promise.all([first, second]);
  assert.equal(c.phase, "playing");
  assert.equal(c.entries.length, 1);
  assert.equal(c.log.filter((e) => e.text.startsWith("Started:")).length, 1);
});

test("a Library handoff while a plain start is activating wins", async () => {
  const releases = [];
  const host = new FakeHost();
  host.activate = () => new Promise((resolve) => releases.push(resolve));
  const c = new MusicSession({ host, ...world(), events: [{ id: "START", name: "Play_Global_Music" }], random: () => 0 });
  const plain = c.begin();
  const sync = { groups: { G: "A", I: "Low" }, parameters: {} };
  const handoff = c.begin({ ...c.libraryStart("a2", sync), sync, takes: { ta2: 0 } });
  for (const release of releases) release();
  await Promise.all([plain, handoff]);
  assert.equal(c.phase, "playing");
  assert.equal(c.log.filter((e) => e.text.startsWith("Started:")).length, 1);
  assert.deepEqual(ids(c), ["a2"]);
  assert.deepEqual(c.entries[0].record.takes, { ta2: 0 });
});

test("overlapping render calls keep busy set until the latest finishes", async () => {
  const { c, host, run } = await setup();
  run(2);
  const resolvers = [];
  host.onRender = () => new Promise((resolve) => resolvers.push(resolve));
  const first = c.render();
  const second = c.render();
  while (resolvers.length < 2) await new Promise((r) => setImmediate(r));
  assert.ok(c.busy);
  resolvers[0]([]);
  await first;
  assert.ok(c.busy, "busy stays set while the second render is still running");
  resolvers[1]([]);
  await second;
  assert.equal(c.busy, null);
  host.onRender = () => Promise.reject(Error("Could not render a2"));
  await assert.rejects(c.render(), /Could not render/);
  assert.equal(c.busy, null);
});

test("downloads re-simulate the log with mid-piece game-sync changes", async () => {
  const { c, host, run } = await setup();
  run(3);
  c.setParameter("fps", 50);
  run(12);
  await c.render({ rate: 48000 });
  const { voices, syncChanges, initialSync, rate } = host.renders[0];
  assert.equal(rate, 48000);
  assert.deepEqual(voices.map((v) => v.segment), ["a1", "a2"]);
  assert.ok(voices.every((v) => Number.isInteger(v.start) && v.committed));
  assert.equal(initialSync.groups.G, "A");
  assert.ok(syncChanges.some((x) => x.at === S(3) && x.sync.parameters.fps === 50));
  assert.ok(syncChanges.some((x) => x.at === S(5) && x.sync.groups.H === "X"));
});

test("saved logs restore picks and records, replay from a selected entry, and bad files are refused", async () => {
  const { c, run } = await setup();
  run(12);
  c.choose(1, "G=B");
  run(37);
  const saved = c.saveLog();
  const file = JSON.parse(saved);
  assert.equal(file.version, 2);
  assert.ok(Array.isArray(file.commands) && Array.isArray(file.marks));
  const restored = await setup();
  restored.c.loadLog(saved);
  assert.equal(restored.c.phase, "paused");
  assert.deepEqual(restored.c.records(), c.records());
  const view = (x) => x.entries.map((e) => [e.id, e.pick, e.history]);
  assert.deepEqual(view(restored.c), view(c));
  assert.equal(restored.c.saveLog(), saved);
  restored.c.seek(2, 1);
  await restored.c.playPause();
  restored.run(16);
  assert.equal(restored.c.entries[restored.c.index].segmentId, "b1");
  for (const [text, message] of [
    ["{", /not a JSON music log/],
    [JSON.stringify({ version: 1, entries: [] }), /earlier version/],
    [saved.replace('"event":"START"', '"event":"missing"'), /Invalid or incompatible/],
    [JSON.stringify({ ...file, commands: [file.commands[0], file.commands[2], file.commands[1]] }), /Invalid or incompatible/],
    [JSON.stringify({ ...file, head: 1 }), /Invalid or incompatible/],
    [JSON.stringify({ ...file, marks: [{ at: 0, entry: 7, id: "continue" }] }), /Invalid or incompatible/],
    [JSON.stringify({ ...file, commands: [...file.commands, { type: "defer", root: "MUSIC", until: 1, at: file.head }] }), /Invalid or incompatible/],
    [JSON.stringify({ ...file, commands: [...file.commands, { type: "resetParameter", parameter: "P", transitionMs: 1e16, at: file.head }] }), /Invalid or incompatible/],
    ["x".repeat(32 * 1024 * 1024 + 1), /too large/],
  ]) {
    const entries = restored.c.entries;
    assert.throws(() => restored.c.loadLog(text), message);
    assert.equal(restored.c.entries, entries);
    assert.equal(restored.c.phase, "playing");
  }
});

// ── Library handoff ──────────────────────────────────────────────────────

test("a Library handoff starts where the chosen piece comes up and continues in order", async () => {
  const { c, host, run } = await setup();
  run(2);
  const sync = { groups: { G: "A", I: "Low" }, parameters: { level: 12 } };
  const route = c.libraryStart("a2", sync);
  assert.equal(route.event, "START");
  assert.equal(c.libraryStart("file:standalone", sync), null);
  assert.equal(c.libraryStart("cl", sync), null);
  await c.begin({ ...route, sync, takes: { ta2: 1 } });
  run(4);
  assert.deepEqual(ids(c), ["a2"]);
  assert.deepEqual(c.entries[0].record.sync, { groups: { ...sync.groups, H: "X" }, parameters: sync.parameters }, "the game's delayed action fired before");
  assert.deepEqual(c.entries[0].record.takes, { ta2: 0 }, "forced takes are ignored");
  near(voicesOf(host, "a2")[0].start, 2.05, "from its pre-entry, at once");
  assert.equal(voicesOf(host, "a1").length, 1, "nothing from before the handoff is played");
  near(c.snapshot().current.position, 1.95, "the log starts at the handoff");
  run(24);
  assert.deepEqual(ids(c), ["a2", "a1"]);
  await c.render();
  const download = host.renders[0];
  assert.equal(Math.min(...download.voices.map((v) => v.start)), 0, "a download starts at the handoff, not with the silence before it");
  assert.deepEqual(download.voices.map((v) => v.segment).slice(0, 2), ["a2", "a1"]);
  assert.ok(download.syncChanges.every((x) => x.at > 0));
  c.loadLog(c.saveLog());
  await c.playPause();
  run(46);
  assert.deepEqual(ids(c).slice(0, 2), ["a2", "a1"]);
});

test("a handoff log whose piece comes up later than it was saved with starts where it does now", async () => {
  const { c, host, run } = await setup();
  const sync = { groups: { G: "A", I: "Low" }, parameters: {} };
  await c.begin({ ...c.libraryStart("a2", sync), sync, takes: {} });
  run(4);
  const handoff = { ...c.handoff },
    data = JSON.parse(c.saveLog());
  // As saved where a2 came up half a second sooner.
  data.handoff = { at: handoff.at - S(0.5), entered: handoff.entered - S(0.5) };
  c.loadLog(JSON.stringify(data));
  assert.deepEqual(ids(c), ["a2"]);
  assert.deepEqual(c.handoff, handoff);
  assert.equal(c.floor, handoff.at);
  assert.equal(c.snapshot().timeline.position, 0);
  await c.render();
  const download = host.renders.at(-1);
  assert.equal(Math.min(...download.voices.map((v) => v.start)), 0, "the download starts with the piece");
  assert.deepEqual(download.voices.map((v) => v.segment), ["a2"]);
  assert.deepEqual(JSON.parse(c.saveLog()).handoff, handoff, "and it is saved so");
});

test("a handoff log finds its piece by name where it now comes up sooner than saved", async () => {
  const { c, run } = await setup();
  const sync = { groups: { G: "A", I: "Low" }, parameters: {} };
  await c.begin({ ...c.libraryStart("a2", sync), sync, takes: {} });
  run(4);
  const handoff = { ...c.handoff },
    data = JSON.parse(c.saveLog());
  assert.equal(handoff.segment, "a2", "the piece is saved");
  assert.deepEqual(data.handoff, handoff);
  // As saved where a2 came up half a second later than it does now.
  data.handoff = { at: handoff.at + S(0.5), entered: handoff.entered + S(0.5), segment: "a2" };
  c.loadLog(JSON.stringify(data));
  assert.deepEqual(ids(c), ["a2"]);
  assert.deepEqual(c.handoff, handoff, "where a2 is entered now, its audio from its pre-entry");
  assert.equal(c.floor, handoff.at);
  assert.equal(c.snapshot().timeline.position, 0);
  assert.deepEqual(JSON.parse(c.saveLog()).handoff, handoff, "and it is saved so");
  // A log that does not name its piece looks from the saved time on, as before.
  delete data.handoff.segment;
  c.loadLog(JSON.stringify(data));
  assert.notDeepEqual(ids(c)[0], "a2");
  // Nor does one naming a piece this music data lacks.
  c.loadLog(JSON.stringify({ ...data, handoff: { ...data.handoff, segment: "nowhere" } }));
  assert.notDeepEqual(ids(c)[0], "a2");
});

test("a Library handoff to a random playlist tries seeds and allows an authored transition", async () => {
  const { c, run } = await setup();
  const sync = { groups: { G: "R", I: "Low" }, parameters: {} };
  await c.begin({ ...c.libraryStart("r3", sync), sync, takes: {} });
  run(2);
  assert.equal(c.entries[0].segmentId, "r3");
  c.choose(0, "G=B");
  run(22);
  assert.ok(ids(c).includes("b1"));
});

test("a Library handoff keeps the chosen situation past the controller's opening cue", async () => {
  const { c, host, run } = await setup();
  const sync = { groups: { G: "A", I: "High" }, parameters: {} };
  await c.begin({ ...c.libraryStart("a1", sync), sync, takes: {} });
  run(1);
  // The controller's cue moves the music to B at once, too soon to be
  // answered: start-up is left to finish unheard (5.5 s: the start event's
  // last timer and a little), the chosen value is set again, and playback
  // begins where the chosen piece comes back.
  assert.deepEqual(ids(c), ["a1"]);
  assert.equal(c.sync.groups.G, "A");
  const keeps = c.timeline.commands.filter((x) => x.by === "keep");
  assert.deepEqual(keeps.map((x) => [x.at, x.groups]), [[S(5.5), { G: "A" }]]);
  assert.equal(voicesOf(host, "a1").length, 2, "once for the plain start in the set-up, once now");
  near(voicesOf(host, "a1")[1].start, 0.05, "heard at once");
  near(voicesOf(host, "a1")[1].offset, 0, "from its own start");
  assert.equal(voicesOf(host, "b1").length, 0, "nothing of start-up is played");
  assert.ok(c.handoff.at > S(5.5), "the log starts where it comes back");
  run(6);
  assert.deepEqual(ids(c), ["a1"], "the chosen piece plays on");
  // After start-up the game's logic acts as it would.
  c.inject({ type: "postEvent", event: "SET_B" });
  run(9);
  assert.ok(ids(c).includes("b1"));
});

test("a Library handoff whose piece never comes up starts from the top and says so", async () => {
  const { c, run } = await setup((w) => {
    w.nodes.PA.pPlayList[0].AkMusicRanSeqPlaylistItem.pPlayList.AkMusicRanSeqPlaylistItem[0].Loop = 0;
  });
  const sync = { groups: { G: "A", I: "Low" }, parameters: {} };
  await c.begin({ ...c.libraryStart("a2", sync), sync, takes: {} });
  run(1);
  assert.deepEqual(ids(c), ["a1"]);
  assert.ok(logged(c, /did not come up/));
});

test("steady playback reuses the track prediction and limits audio lookahead", async () => {
  const { c, host } = await setup();
  const tl = c.timeline, preview = tl.preview.bind(tl);
  let predictions = 0, lookaheads = 0;
  tl.preview = (commands, options) => {
    if (options.stop) predictions++;
    else lookaheads++;
    return preview(commands, options);
  };
  for (let i = 1; i <= 25; i++) {
    host.t = i * 0.08;
    c.tick();
    c.snapshot();
  }
  assert.ok(predictions <= 2);
  assert.ok(lookaheads >= 3 && lookaheads <= 5);
});

test("seeking beyond a kept command leaves previews and playback usable", async () => {
  const { c } = await setup();
  c.schedule.changes.push({ kind: "keep", at: S(1), command: { type: "setGameSync", groups: { G: "B" } } });
  c.seek(0, 2);
  assert.deepEqual(c.schedule.preview(), []);
  assert.doesNotThrow(() => c.snapshot());
});

test("a second audition click during activation returns to playing", async () => {
  const { c, host } = await setup();
  let ready;
  host.resume = () => new Promise(resolve => { ready = resolve; });
  const first = c.audition(0, "G=B");
  await c.audition(0, "G=B");
  ready();
  await first;
  assert.equal(c.trial, null);
  assert.equal(c.phase, "playing");
  assert.equal(c.awaiting, null);
});

test("a saved startup can enter a piece before its audio starts", async () => {
  const { c, run } = await setup();
  run(2);
  const log = JSON.parse(c.saveLog());
  log.handoff = { entered: 0, at: S(0.05) };
  c.loadLog(JSON.stringify(log));
  assert.deepEqual(c.handoff, log.handoff);
  log.handoff.at = log.head + 1;
  assert.throws(() => c.loadLog(JSON.stringify(log)), /Invalid/);
});

test("the transport shows loading through activation and the first audio wait", async () => {
  const { c, host } = await setup();
  c.reset();
  let activate;
  host.activate = () => new Promise(resolve => { activate = resolve; });
  const cancelled = c.begin();
  assert.equal(c.snapshot().starting, true);
  c.stop();
  activate();
  await cancelled;
  assert.equal(c.phase, "setup");
  assert.equal(c.snapshot().starting, false);

  const started = c.begin();
  host.ready = () => false;
  activate();
  await started;
  assert.equal(c.snapshot().starting, true);
  host.ready = () => true;
  c.tick();
  assert.equal(c.snapshot().starting, false);
  await c.pause();
  const resumed = c.playPause();
  assert.equal(c.snapshot().starting, true);
  await resumed;
  assert.equal(c.snapshot().starting, false);
  assert.equal(c.phase, "playing");

  c.reset();
  host.activate = async () => { throw Error("activation failed"); };
  await assert.rejects(c.begin(), /activation failed/);
  assert.equal(c.snapshot().starting, false);
});

test("play pressed while a pause is still taking effect plays on", async () => {
  const { c, host, run } = await setup();
  run(1);
  let suspended;
  host.suspend = () => new Promise((resolve) => (suspended = resolve));
  const pausing = c.pause();
  assert.equal(c.phase, "paused");
  assert.equal(c.snapshot().starting, false, "the Play button is enabled meanwhile");
  await c.playPause();
  assert.equal(c.phase, "playing", "not dropped");
  suspended();
  await pausing;
  assert.equal(c.phase, "playing");
  assert.equal(c.awaiting, null);
  assert.equal(host.calls.resume, 1);
});

// ── Pauses still settling (FakeHost.hold) ───────────────────────────────
// The host's suspend() and resume() settle in the order made, as an
// AudioContext's do: a resume made during a held suspend waits for it.

const progress = (c) => c.snapshot().timeline.position;

test("pause then play at once: the music plays on once the suspend settles", async () => {
  const { c, host, run } = await setup();
  run(1);
  const gate = host.hold("suspend");
  const pausing = c.pause();
  assert.equal(c.phase, "paused");
  const playing = c.playPause();
  assert.equal(gate.pending, 1, "the suspend is still under way");
  assert.equal(host.state, "running");
  gate.release();
  await Promise.all([pausing, playing]);
  assert.equal(c.phase, "playing");
  assert.equal(c.awaiting, null);
  assert.equal(c.snapshot().starting, false);
  assert.deepEqual([host.calls.suspend, host.calls.resume], [1, 1]);
  assert.equal(host.state, "running", "the resume came after the suspend");
  const at = progress(c);
  run(3);
  assert.ok(progress(c) > at, "the log moves on");
});

test("pause, play and pause again while the suspend is held: paused, and the audio too", async () => {
  const { c, host, run } = await setup();
  run(1);
  const gate = host.hold("suspend");
  const steps = [c.pause(), c.playPause(), c.pause()];
  gate.release();
  await Promise.all(steps);
  assert.equal(c.phase, "paused");
  assert.equal(c.awaiting, null);
  assert.equal(host.state, "suspended", "the last call wins");
  const at = progress(c);
  run(3);
  assert.equal(progress(c), at, "the log stands still");
});

test("pause then stop while the suspend is held: stopped, the audio running, and play starts again", async () => {
  const { c, host, run } = await setup();
  run(2);
  const gate = host.hold("suspend");
  const pausing = c.pause();
  c.stop();
  assert.equal(c.phase, "stopped");
  gate.release();
  await pausing;
  assert.equal(c.phase, "stopped", "the settled pause does not undo the stop");
  assert.equal(c.awaiting, null);
  await new Promise(setImmediate); // stop's resume is not awaited by anyone
  assert.equal(host.state, "running", "stop's resume came after the suspend");
  const voices = host.voices.length;
  await c.playPause();
  assert.equal(c.phase, "playing");
  run(4);
  assert.ok(host.voices.length > voices, "the entry starts again");
});

test("a held resume: play from paused waits for it, and a stop meanwhile wins", async () => {
  const { c, host, run } = await setup();
  run(1);
  await c.pause();
  assert.equal(host.state, "suspended");
  const gate = host.hold("resume");
  const playing = c.playPause();
  assert.equal(c.snapshot().starting, true, "loading while the audio resumes");
  assert.equal(c.phase, "paused");
  c.stop();
  gate.release();
  await playing;
  assert.equal(c.phase, "stopped");
  assert.equal(c.awaiting, null);
  assert.equal(host.state, "running");
});
