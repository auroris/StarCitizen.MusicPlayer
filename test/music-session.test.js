import test from "node:test";
import assert from "node:assert/strict";
import { RATE, cueHash, fromSeconds as S, toSeconds } from "../public/music-engine.js";
import { EXIT, action, meter, rule } from "./helpers/music-fixtures.js";
import { FakeHost } from "./helpers/music-session-host.js";
import { game, ids, logged, loopWorld, finishWorld, main, near, setup, voicesOf } from "./helpers/music-session-setup.js";

test("Where next uses the manual slider route, including a held pick", async () => {
  const driven = w => { w.settings.switchGroups = { G: { parameter: "p", points: [[0, "A"], [10, "B"]] } }; };
  const manual = await setup(driven);
  manual.run(1);
  manual.c.setParameter("p", 10);
  manual.run(6);
  for (const timing of ["soon", "last"]) {
    const { c, run } = await setup(driven);
    run(1);
    c.pick(0, "G=B", timing);
    if (timing === "last") {
      assert.equal(c.schedule.held?.option, "G=B");
      assert.equal(c.sync.parameters.p, undefined);
    }
    run(timing === "last" ? 11 : 6);
    assert.equal(c.sync.parameters.p, 10);
    assert.equal(c.sync.groups.G, undefined);
    assert.equal(c.entries[1].segmentId, manual.c.entries[1].segmentId);
  }
});

test("weighted file picks agree across audition, playback, log replay and download", async () => {
  const weighted = w => {
    const random = w.nodes.PR.pPlayList[0].AkMusicRanSeqPlaylistItem.pPlayList.AkMusicRanSeqPlaylistItem;
    random.bIsUsingWeight = "1";
    random.bIsShuffle = "1";
    random.wAvoidRepeatCount = "1";
    random.pPlayList.AkMusicRanSeqPlaylistItem.forEach((child, i) => child.Weight = [0, 1, 7][i]);
    w.settings.switchGroups = { G: { parameter: "situation", points: [[0, "A"], [10, "R"]] } };
  };
  for (const segment of ["r2", "r3"]) {
    const { c, host, run } = await setup(weighted);
    run(1);
    const options = c.entries[0].options.filter(o => o.id.startsWith("G=R/"));
    assert.deepEqual(options.map(o => o.id).sort(), ["G=R/r2", "G=R/r3"]);
    const option = "G=R/" + segment;
    await c.audition(0, option);
    run(5);
    assert.ok(voicesOf(host, segment).length);
    c.pick(0, option, "last");
    run(45);
    assert.equal(c.sync.parameters.situation, 10);
    assert.equal(c.entries[1].segmentId, segment);
    const sequence = ids(c);
    assert.ok(sequence.length > 3);
    const saved = c.saveLog();
    await c.render();
    const expected = host.renders.at(-1);
    const replay = await setup(weighted, { random: () => 0.75 });
    replay.c.loadLog(saved);
    assert.deepEqual(ids(replay.c), sequence);
    for (let i = 0; i < 2; i++) {
      await replay.c.render();
      assert.deepEqual(replay.host.renders.at(-1), expected);
    }
  }
});

test("brick choices rank unheard segments, then prior offers, using only preceding entries", async () => {
  const { c, run } = await setup();
  run(1);
  const first = c.entries[0];
  const b = first.choices.get("G=B");
  first.choices = new Map([[b.id, b]]);
  first.records.set("bridge", { segment: "c1" });
  first.records.set("another", { segment: "r1" });
  c.entries.push({ segmentId: "d1" }); // Ahead of the brick being built.
  const choices = c.shortlist(1, first.segmentId);
  const order = choices.map((x) => x.id);
  assert.ok(order.indexOf("G=D") < order.indexOf("G=B"));
  assert.ok(order.indexOf("G=R/r2") < order.indexOf("G=B"));
  assert.ok(order.indexOf("G=B") < order.indexOf("G=R/r1"));
  assert.ok(order.indexOf("G=R/r2") < order.indexOf("G=C"));
  assert.equal(choices.find((x) => x.id === "G=D").historyLabel, "Unheard music");
  assert.equal(choices.find((x) => x.id === "G=B").historyLabel, "Unheard music");
});

test("playlist pieces chain with the next entry cue on the current exit cue", async () => {
  const { host, run } = await setup();
  run(8);
  const [a1] = voicesOf(host, "a1"),
    [a2] = voicesOf(host, "a2");
  near(a1.start, 0.05, "first piece starts at once");
  near(a2.start + 0.5, a1.start + 9, "entry on exit");
  assert.equal(voicesOf(host, "cl").length, 0, "logic plays no audio");
});

test("playlist fades follow the source exit and incoming pre-entry", async () => {
  const { c, run } = await setup((w) => {
    const r = rule("a2", "ExitMarker", { fadeOut: 500, fadeIn: 500 });
    r.AkMusicTransSrcRule.iFadeOffset = "500";
    r.AkMusicTransDstRule.iFadeOffset = "-500";
    w.nodes.PA.pRules = { AkMusicTransitionRule: r };
  });
  run(10);
  const [a, b] = c.records().map((e) => e.items[0]);
  near(a.points.at(-1)[0], 9.5, "source fade ends after exit");
  near(a.end, 9.5, "source stops at fade end");
  near(b.points.at(-1)[0], 9, "destination fade ends at entry");
});

test("triggered stingers use the host grid, survive save, load and seek, respect cooldown and are downloaded", async () => {
  const { c, run, host } = await setup((w) => {
    w.nodes.PA.pStingers = {
      CAkStinger: { TriggerID: "accent", SegmentID: "d1", SyncPlayAt: { label: "NextGrid" }, DontRepeatTime: "3000", numSegmentLookAhead: "0" },
    };
    w.nodes.accentEvent = { type: "CAkEvent", actions: ["trigger"] };
    w.nodes.trigger = action("CAkActionTrigger", { idExt: "accent" });
  });
  run(2.2);
  c.inject({ type: "postEvent", event: "accentEvent" });
  c.inject({ type: "postEvent", event: "accentEvent" });
  run(3.5);
  const overlays = () => c.records()[0].items.filter((i) => i.kind === "stinger");
  assert.equal(overlays().length, 1);
  near(overlays()[0].start, 3, "entry placed on the grid");
  assert.equal(voicesOf(host, "d1").length, 1);
  const at = c.at();
  c.loadLog(c.saveLog());
  c.seek(at.index, at.seconds);
  await c.playPause();
  run(3.7);
  c.inject({ type: "postEvent", event: "accentEvent" });
  assert.equal(overlays().length, 1);
  assert.equal(voicesOf(host, "d1").length, 2, "the sounding accent is played again from the seek");
  assert.ok(voicesOf(host, "d1")[1].offset > 0, "part-way");
  assert.deepEqual(ids(c), ["a1"]);
  await c.render();
  const rendered = host.renders[0].voices.filter((v) => v.segment === "d1");
  assert.deepEqual(rendered.map((v) => v.start), [S(3.05)]);
});

test("LastExitTime returns to the source sync position across save and load", async () => {
  const { c, run } = await setup((w) => {
    w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PA", "Immediate", { entry: "LastExitTime" }));
  });
  run(3.2);
  game(c, "G", "B");
  run(6);
  const at = c.at();
  c.loadLog(c.saveLog());
  c.seek(at.index, at.seconds);
  await c.playPause();
  c.setCondition("G", "A");
  run(7);
  assert.deepEqual(ids(c), ["a1", "b1", "a1"]);
  near(main(c.records()[2]).offset, 5, "resumes at last exit");
});

test("a first LastExitTime visit aligns the destination entry cue", async () => {
  const { c, run } = await setup((w) => {
    w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PC", "NextGrid", { entry: "LastExitTime" }));
  });
  run(2.2);
  game(c, "G", "C");
  run(3.5);
  assert.deepEqual(ids(c), ["a1", "c1"]);
  near(toSeconds(c.entries[1].enteredAt - c.entries[1].origin), 0.5, "uses authored entry");
});

test("a filtered stinger cue in the next segment requires look-ahead", async () => {
  for (const lookAhead of [0, 1]) {
    const { c, run } = await setup((w) => {
      w.segments.get("a2").markers.AkMusicMarkerWwise.push({ id: "1001", pMarkerName: "Accent", fPosition: "2000" });
      w.nodes.PA.pStingers = {
        CAkStinger: {
          TriggerID: "accent",
          SegmentID: "d1",
          SyncPlayAt: { label: "NextUserMarker" },
          uCueFilterHash: cueHash("Accent"),
          numSegmentLookAhead: String(lookAhead),
        },
      };
    });
    run(7);
    c.inject({ type: "postTrigger", trigger: "accent" });
    const accents = c.records()[0].items.filter((item) => item.kind === "stinger");
    assert.equal(accents.length, lookAhead);
    if (lookAhead) near(accents[0].start, 10.5, "uses matching next-segment marker");
  }
});

test("every music piece is a log entry; transition pieces and logic are not", async () => {
  const { c, run } = await setup((w) => {
    w.nodes.tr = { type: "CAkMusicSegment", AkMeterInfo: meter, parent: ["MUSIC"] };
    w.segments.set("tr", { ...w.segments.get("b1"), id: "tr", durationMs: 2000, markers: { AkMusicMarkerWwise: [{ id: EXIT, fPosition: "2000" }] } });
    const r = rule("PB", "NextBar", { fadeOut: 1000 });
    r.AllocTransObjectFlag = "1";
    r.AkMusicTransitionObject = {
      segmentID: "tr",
      fadeInParams: { transitionTime: "0", iFadeOffset: "0" },
      fadeOutParams: { transitionTime: "0", iFadeOffset: "0" },
      bPlayPreEntry: "1",
      bPlayPostExit: "1",
    };
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = r;
  });
  run(9.3);
  assert.deepEqual(ids(c), ["a1", "a2"]);
  const s = c.snapshot();
  assert.deepEqual(s.entries.map((e) => e.state), ["past", "current"]);
  assert.equal(s.current.index, 1);
  game(c, "G", "B");
  run(14);
  assert.deepEqual(ids(c), ["a1", "a2", "b1"], "the bridge is no entry");
  assert.ok(c.records()[2].items.some((i) => i.kind === "bridge"), "it is downloaded with the entry it leads to");
});

test("the default continues, Continue names the next piece, and rows never lock", async () => {
  const { c, host, run } = await setup();
  run(1);
  const e = c.snapshot().entries[0];
  assert.equal(e.selected, "continue");
  assert.equal(e.isDefault, true);
  assert.equal(e.options[0].label, "Continue · Part 2 of 2");
  assert.ok(e.options.some((o) => o.id === "G=B" && o.label === "Situation: Battle"));
  for (const t of [7, 7.2, 9.3, 26.2]) {
    run(t);
    assert.ok(c.snapshot().entries.every((x) => x.locked === false));
  }
  assert.deepEqual(ids(c).slice(0, 2), ["a1", "a2"]);
  assert.equal(voicesOf(host, "a2").length, 1);
});

test("an option is a game-input change at the playhead and the music moves by the authored rule", async () => {
  const { c, host, run } = await setup();
  run(3);
  c.choose(0, "G=B");
  assert.equal(c.sync.groups.G, "B", "applied at once");
  const e = c.snapshot().entries[0];
  assert.equal(e.selected, "G=B");
  assert.equal(e.isDefault, false);
  assert.ok(e.history.some((l) => l.text === "Chosen: Situation: Battle"));
  assert.ok(e.history.some((l) => /Transition to .* · Next Bar/.test(l.text)));
  assert.deepEqual(c.timeline.commands.at(-1), { type: "setGameSync", groups: { G: "B" }, by: "pick", entry: 0, option: "G=B", at: S(3) });
  run(5.3);
  near(voicesOf(host, "b1")[0].start, 3.05, "on the next bar, as the rule says");
  assert.equal(voicesOf(host, "a2").length, 0);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  // The view gets what made each line, and where each entry sits on the
  // whole log's bar: there, a line falls at the entry's offset plus its time.
  const snap = c.snapshot(),
    [a1, b1] = snap.entries,
    pick = a1.history.find((l) => l.kind === "pick");
  assert.deepEqual([pick.entry, pick.option, pick.commands.map((i) => c.timeline.commands[i].by)], [0, "G=B", ["pick"]]);
  assert.ok(a1.history.some((l) => l.kind === "transition" && l.when != null));
  assert.equal(a1.offset, 0);
  near(b1.offset, c.entries[1].origin / RATE - c.entries[0].origin / RATE, "the origin of b1 from a1's");
  c.seekLog(b1.offset + 1);
  assert.deepEqual([c.snapshot().current.index, Math.round(c.snapshot().current.position * 100) / 100], [1, 1]);
});

test("a game event moving the music ends the entry early", async () => {
  const { c, run } = await setup();
  run(3.2);
  game(c, "G", "B");
  run(5.3);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  near(c.snapshot().entries[0].position, 5, "left at the bar");
});

test("delayed effects of an event happen later", async () => {
  const { c, run } = await setup();
  run(4.9);
  assert.equal(c.sync.groups.H, undefined);
  run(5.1);
  assert.equal(c.sync.groups.H, "X");
});

test("an event cue in the logic lane changes a state that moves the music", async () => {
  const { c, host, run } = await setup();
  run(1.2);
  game(c, "I", "High");
  run(3);
  assert.equal(c.sync.groups.G, "A", "not before the controller's cue");
  run(3.3);
  assert.equal(c.sync.groups.G, "B");
  assert.equal(host.syncs.at(-1).groups.G, "B", "layers told");
  run(5.3);
  assert.deepEqual(ids(c), ["a1", "b1"]);
});

test("seeking back replays the log and keeps later entries with their choices", async () => {
  const { c, host, run } = await setup();
  run(12);
  c.choose(1, "G=B");
  run(37);
  assert.deepEqual(ids(c), ["a1", "a2", "b1", "b1", "b1"]);
  const before = c.entries.map((e) => e.id);
  c.seek(1, 2);
  const s = c.snapshot();
  assert.deepEqual(s.entries.map((e) => e.state), ["past", "current", "ahead", "ahead", "ahead"]);
  near(s.current.position, 2, "from two seconds in");
  near(voicesOf(host, "a2").at(-1).offset, 2, "offset");
  run(37 + 16);
  assert.deepEqual(c.entries.slice(0, 5).map((e) => e.id), before, "same entries");
  assert.equal(c.entries[1].pick, "G=B", "choice replayed");
  assert.equal(c.snapshot().current.index, 3);
});

test("random playlists and takes come out the same when replayed", async () => {
  const { c, run } = await setup(null, { random: () => 0.37, before: (c) => c.setCondition("G", "R") });
  run(30);
  const first = c.entries.map((e) => [e.id, e.segmentId, e.record.takes]);
  assert.ok(first.length >= 7);
  assert.ok(new Set(first.map((x) => x[1])).size > 1, "it is random");
  c.seek(1, 0);
  run(60);
  const again = c.entries.slice(0, first.length).map((e) => [e.id, e.segmentId, e.record.takes]);
  assert.deepEqual(again, first);
});

test("choosing in an older entry drops the later ones and plays on from it", async () => {
  const { c, host, run } = await setup();
  run(30);
  assert.deepEqual(ids(c), ["a1", "a2", "a1"]);
  c.choose(0, "G=C");
  assert.deepEqual(ids(c), ["a1"]);
  assert.equal(c.snapshot().current.index, 0);
  near(voicesOf(host, "a1").at(-1).start, 30.05, "entry 0 starts again");
  run(40);
  assert.deepEqual(ids(c), ["a1", "c1"]);
});

test("changing a live condition keeps the log and reset keeps the conditions", async () => {
  const { c, run } = await setup();
  run(3);
  c.setCondition("G", "B");
  assert.equal(c.snapshot().phase, "playing");
  assert.deepEqual(ids(c), ["a1"]);
  run(8);
  assert.deepEqual(ids(c), ["a1", "b1"]);
  c.reset();
  const s = c.snapshot();
  assert.equal(s.phase, "setup");
  assert.equal(s.entries.length, 0);
  assert.equal(s.conditions.find((x) => x.id === "G").value, "B");
});

test("pause freezes playback; stop keeps the log and play restarts the entry", async () => {
  const { c, host, run, set } = await setup();
  run(10);
  await c.playPause();
  assert.equal(c.snapshot().phase, "paused");
  const voices = host.voices.length;
  run(40);
  assert.equal(host.voices.length, voices, "nothing new while paused");
  assert.deepEqual(ids(c), ["a1", "a2"]);
  set(10); // a suspended audio clock has not moved
  await c.playPause();
  assert.equal(c.snapshot().phase, "playing");
  c.stop();
  assert.equal(c.snapshot().phase, "stopped");
  assert.equal(c.snapshot().entries.length, 2);
  assert.ok(host.voices.every((v) => host.ended.includes(v)));
  c.seek(0, 3);
  assert.equal(c.snapshot().current.index, 0);
  await c.playPause();
  near(voicesOf(host, "a1").at(-1).offset, 3, "plays from the seek");
});

test("a stop command is recorded on the sounding card", async () => {
  const { c, run } = await setup();
  run(2);
  assert.ok(!c.snapshot().entries[0].history.some(line => line.text === "Stop playback"));
  c.inject({ type: "stopLane", root: "MUSIC" });
  run(3);
  assert.equal(c.snapshot().entries[0].history.filter(line => line.text === "Stop playback").length, 1);
});

test("the outgoing row follows a grid transition's fade through its scheduled end", async () => {
  const { c, run } = await setup((w) => {
    const r = rule("PB", "NextGrid", { fadeOut: 2000 });
    r.AkMusicTransSrcRule.iFadeOffset = "2000";
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = r;
  });
  run(3.2);
  game(c, "G", "B");
  run(4.5);
  const source = c.entries[0],
    record = main(c.records()[0]);
  near(record.points.at(-17)[0], source.endPos, "fade begins at handoff");
  near(record.stop, source.endPos + 2, "fade ends at offset");
  const row = () => c.snapshot().entries[0];
  assert.equal(row().fading, true);
  const fadeLines = (entry) => entry.history.filter(line => line.text.startsWith("Fade out over"));
  assert.deepEqual(fadeLines(row()).map(line => line.text), ["Fade out over 2 s"]);
  assert.deepEqual(fadeLines(c.snapshot().entries[1]), []);
  near(row().position, 4.45, "outgoing row advances");
  run(7);
  assert.equal(row().fading, false);
  assert.equal(fadeLines(row()).length, 1);
  near(row().position, record.stop, "outgoing row stops at silence");
});

test("a zero-offset source fade finishes on the handoff grid point", async () => {
  const { c, run } = await setup((w) => {
    w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "NextBar", { fadeOut: 1000 });
  });
  run(3.2);
  game(c, "G", "B");
  run(4.4);
  const record = main(c.records()[0]);
  near(record.stop, 5, "stop on the bar");
  near(record.points.at(-17)[0], 4, "fade starts before the bar");
  run(6);
  near(c.snapshot().entries[0].position, 5, "row stops at the handoff");
});

test("download records keep each entry's timing, overlaps and cuts", async () => {
  const { c, run } = await setup();
  run(3.2);
  game(c, "G", "B");
  run(6);
  c.choose(1, "G=C");
  run(14);
  assert.deepEqual(ids(c), ["a1", "b1", "c1"]);
  const [a, b, d] = c.records();
  near(a.at, 0, "first");
  near(b.at, 5, "b1 starts on the bar");
  near(d.at, 12.5, "c1's entry lands on b1's exit");
  near(main(a).end, 5, "a1 cut at the bar");
  near(c.snapshot().entries[0].position, 5, "cut row stops at the bar");
  near(main(b).start, 5, "b1 start");
  near(main(b).end, 13, "b1 plays its post-exit");
  near(main(d).start, 12.5, "c1 pre-entry overlaps");
});

test("errors never stop the clock", async () => {
  const errors = [];
  const { c, host, run } = await setup(null, { onError: (e) => errors.push(e) });
  run(10);
  host.gameSync = () => {
    throw Error("boom");
  };
  game(c, "G", "B");
  host.gameSync = () => {};
  run(30);
  assert.equal(c.snapshot().phase, "playing");
  assert.equal(errors.length, 1);
  assert.equal(errors[0].message, "boom");
  assert.ok(logged(c, /Something went wrong: boom/));
});

test("a situation with nothing to play is silent and says so", async () => {
  const { c, host } = await setup(null, { before: (c) => c.setCondition("G", "Z") });
  assert.equal(voicesOf(host, "a1").length, 0);
  assert.ok(logged(c, /No music for this situation/));
});
