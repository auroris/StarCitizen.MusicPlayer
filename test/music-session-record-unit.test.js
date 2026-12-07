// The record derived from a run of the engine (music-session-record.js):
// entries, history lines, voice records and the ranked ways on. The session
// is a small stand-in giving the record its catalog, nodes, settings, names
// and note sink; the engine is real, on the shared fixture catalog.
import test from "node:test";
import assert from "node:assert/strict";
import { Catalog } from "../public/music-engine-catalog.js";
import { MusicTimeline } from "../public/music-engine-timeline.js";
import { RATE } from "../public/music-engine.js";
import { setupBundles } from "../public/music-advisor.js";
import { CONTINUE, FINISH, INVALID, Record } from "../public/music-session-record.js";
import { startCommands } from "../public/music-session-start.js";
import { world } from "./helpers/music-fixtures.js";
import { EVENTS } from "./helpers/music-session-setup.js";

function sessionOf(tweak, o = {}) {
  const w = world();
  tweak?.(w);
  const notes = [];
  return {
    notes,
    catalog: new Catalog(w),
    nodes: w.nodes,
    segments: w.segments,
    settings: w.settings,
    bundles: setupBundles(EVENTS, w.nodes),
    musicRoot: "MUSIC",
    label: (id) => "L" + id,
    trackName: (target, segment) => target + "/" + segment,
    segmentName: (id) => "S" + id,
    eventLabel: (id) => "E" + id,
    layersOf: () => null,
    note: (kind, text) => notes.push([kind, text]),
    ...o,
  };
}
// A record fed by a timeline, the way the session's runTo feeds it.
function run(s, { live = true, floor, layers, seed = 0, start = { G: "A" } } = {}) {
  const tl = new MusicTimeline({ catalog: s.catalog, seed });
  const r = new Record(s, { live, floor, layers });
  const command = (c) => {
    const notes = tl.command(c);
    r.feed({ at: tl.time, command: tl.log.at(-1), notes }, tl.engine);
  };
  const to = (t) => {
    for (let n; (n = tl.next()) != null && n < t; ) r.feed(tl.step(), tl.engine);
    tl.advance(t);
  };
  for (const c of startCommands("START", { groups: start, parameters: {} })) command(c);
  return { tl, r, command, to };
}
const sync = (groups, parameters = {}) => ({ groups, parameters });
const inputIds = (e) => e.options.filter((o) => o.kind === "input").map((o) => o.id);

test("the option ids the view knows", () => {
  assert.deepEqual([CONTINUE, FINISH, INVALID], ["continue", "finish", "Invalid or incompatible Music Logic log."]);
});

test("a new record is empty", () => {
  const r = new Record(sessionOf());
  assert.equal(r.current(), null);
  assert.equal(r.owner("v1"), null);
  assert.equal(r.voice("v1"), null);
  assert.deepEqual(r.sounded(Infinity), []);
  assert.deepEqual([r.floor, r.live, r.layers.size], [0, false, 0]);
});

test("optionKey: the groups, and only the parameters that drive switches", () => {
  const s = sessionOf(null, { settings: { switchGroups: { S: { parameter: 7 } } } });
  const r = new Record(s);
  assert.deepEqual([...r.switchParameters], ["7"], "ids as strings");
  const a = r.optionKey(sync({ G: "A" }, { 7: 1, other: 5 }));
  assert.equal(a, JSON.stringify([{ G: "A" }, [["7", 1]]]));
  assert.equal(r.optionKey(sync({ G: "A" }, { 7: 1, other: 9 })), a, "a parameter driving nothing does not count");
  assert.notEqual(r.optionKey(sync({ G: "A" }, { 7: 2 })), a);
  assert.notEqual(r.optionKey(sync({ G: "B" }, { 7: 1 })), a);
  assert.deepEqual([...new Record(sessionOf(null, { settings: undefined })).switchParameters], [], "no settings");
});

test("alternatives: the music root's ways on, worked out once per key", () => {
  const r = new Record(sessionOf());
  const list = r.alternatives(sync({ G: "A" }));
  assert.deepEqual(list.map((c) => [c.id, c.target]), [["G=B", "PB"], ["G=C", "PC"], ["G=D", "PD"], ["G=F", "PF"], ["G=K", "PG"], ["G=R", "PR"]]);
  assert.deepEqual(list[0].changes, [["G", "B"]]);
  assert.equal(r.alternatives(sync({ G: "A" }, { unrelated: 1 })), list, "the same key: the same list");
  assert.notEqual(r.alternatives(sync({ G: "B" })), list);
  assert.deepEqual(new Record(sessionOf(null, { musicRoot: null })).alternatives(sync({ G: "A" })), [], "no music root");
});

test("shortlist ranks unheard music first, then mixes, unknowns and music heard before", () => {
  const r = new Record(sessionOf());
  const s = sync({ G: "A" });
  // Ways on as the advisor would list them, worst first.
  r.memo = {
    key: r.optionKey(s),
    list: [
      { id: "heard", target: "PA", overlap: 1, elsewhere: false },
      { id: "unknown", target: "PL", overlap: 1, elsewhere: false },
      { id: "heardToo", target: "PA", overlap: 1, elsewhere: false },
      { id: "far", target: "PB", overlap: 1, elsewhere: true },
      { id: "fresh", target: "PB", overlap: 1, elsewhere: false },
    ],
  };
  r.entries = [{ segmentId: "a2", records: new Map(), choices: new Map() }];
  const list = r.shortlist(1, "a1", s);
  // PA holds a1 (playing) and a2 (heard in entry 0): heard; PL's only piece is silent: unknown.
  // A way on elsewhere in the game comes last whatever its rank.
  assert.deepEqual(list.map((c) => [c.id, c.rank]), [["fresh", 0], ["unknown", 2], ["heard", 3], ["heardToo", 3], ["far", 0]]);
  assert.deepEqual(list.map((c) => c.historyLabel), ["Unheard music", "Music unknown", "Heard before", "Heard before", "Unheard music"]);
  assert.deepEqual(list.map((c) => c.sameMusic), [false, false, false, true, false], "the second way to the same heard music");
  assert.deepEqual(list[0].leave, { sync: "NextBar", filter: null }, "how the playing piece is left for it");
});

test("shortlist: a mix of heard and unheard pieces ranks between", () => {
  const r = new Record(sessionOf());
  const s = sync({ G: "A" });
  r.memo = { key: r.optionKey(s), list: [{ id: "x", target: "PA", overlap: 1, elsewhere: false }] };
  const [c] = r.shortlist(0, "a1", s);
  assert.deepEqual([c.rank, c.historyLabel, c.previous], [1, "Includes unheard music", false]);
});

test("shortlist: what was offered before for an earlier entry comes after fresh offers", () => {
  const r = new Record(sessionOf());
  const s = sync({ G: "A" });
  r.memo = {
    key: r.optionKey(s),
    list: [
      { id: "G=C", target: "PC", overlap: 1, elsewhere: false },
      { id: "G=D", target: "PD", overlap: 1, elsewhere: false },
      { id: "G=B", target: "PB", overlap: 1, elsewhere: false },
    ],
  };
  r.entries = [
    { segmentId: "b1", records: new Map([["v", { segment: "c1" }]]), choices: new Map([["G=C", { target: "PC" }]]) },
    { segmentId: "x", records: new Map(), choices: new Map([["G=D", { target: "OTHER" }]]) },
  ];
  const list = r.shortlist(2, "a1", s);
  assert.deepEqual(list.map((c) => [c.id, c.rank, c.previous]), [
    ["G=D", 0, false],
    ["G=B", 3, false],
    ["G=C", 3, true],
  ], "b1 and c1 (a voice of entry 0) were heard; G=D was offered for another target");
  assert.equal(list[2].historyLabel, "Heard before · Offered before");
  // Only entries before the index count.
  assert.deepEqual(r.shortlist(0, "a1", s).map((c) => c.previous), [false, false, false]);
});

test("shortlist: among equals the wider overlap comes first", () => {
  const r = new Record(sessionOf());
  const s = sync({ G: "A" });
  r.memo = {
    key: r.optionKey(s),
    list: [
      { id: "narrow", target: "PC", overlap: 1, elsewhere: false },
      { id: "wide", target: "PD", overlap: 3, elsewhere: false },
    ],
  };
  assert.deepEqual(r.shortlist(0, "a1", s).map((c) => c.id), ["wide", "narrow"]);
});

test("the first entry: its piece, path, timing and ways on", () => {
  const s = sessionOf();
  const { r, to } = run(s);
  to(1.5 * RATE);
  assert.equal(r.entries.length, 1);
  const e = r.current();
  assert.deepEqual(
    [e.id, e.index, e.segmentId, e.target, e.name, e.path, e.duration, e.entry, e.exit, e.origin, e.enteredAt],
    ["e0@0", 0, "a1", "PA", "PA/a1", ["Value A"], 9.9, 1, 9, 2400, 0],
  );
  assert.deepEqual(e.record.sync, { groups: { G: "A", I: "Low" }, parameters: {} }, "the inputs it entered under");
  assert.equal(r.owner(e.voice), e);
  assert.ok(e.records.has(e.voice));
  assert.deepEqual(e.options[0], { id: CONTINUE, kind: "own", label: "Continue · Sa2", detail: "" }, "a2 follows in the playlist");
  assert.ok(!e.options.some((o) => o.id === FINISH), "an outro under a second offers no Finish");
  assert.deepEqual(inputIds(e), ["G=B", "G=C", "G=D", "G=F", "G=K", "G=R/r1", "G=R/r2", "G=R/r3"]);
  assert.deepEqual(e.options[1], {
    id: "G=B",
    kind: "input",
    label: "Situation: Battle",
    music: "LPB",
    needs: [{ group: "G", name: "Situation", value: "B", valueName: "Battle" }],
    elsewhere: false,
    sync: "at the next bar",
    status: "Unheard music",
    detail: "LPB · Unheard music",
  });
  assert.equal(e.repeats, false);
  assert.deepEqual(r.points(e), { anywhere: false, at: r.points(e).at });
  assert.ok(r.points(e).at.length > 0);
});

test("a live record tells the session what happens; a replayed one does not", () => {
  const live = sessionOf();
  run(live).to(RATE);
  assert.deepEqual(live.notes, [
    ["state", "Situation → Value A"],
    ["switch", "Intensity → Value Low"],
    ["segment", "Now: PA/a1"],
    ["transition", "Game logic · Scl"],
  ]);
  const replay = sessionOf();
  run(replay, { live: false }).to(RATE);
  assert.deepEqual(replay.notes, []);
});

test("a pick is a history line; the transition it plans another; the next piece a new entry", () => {
  const s = sessionOf();
  const { r, tl, command, to } = run(s);
  to(1.5 * RATE);
  command({ type: "setGameSync", groups: { G: "B" }, by: "pick", entry: 0, option: "G=B" });
  assert.equal(r.entries[0].leaveAt, 146400, "where the music leaves a1, at the next bar");
  to(4 * RATE);
  const [a1, b1] = r.entries;
  assert.equal(a1.taken, "G=B");
  assert.deepEqual(a1.history, [
    { at: 1.45, text: "Chosen: LPB · Situation: Battle" },
    { at: 1.45, text: "Transition to LPB · Next Bar", when: 3 },
  ]);
  assert.equal(a1.endPos, 3, "where b1 took over, seconds into a1");
  assert.deepEqual([b1.index, b1.segmentId, b1.enteredAt, b1.id], [1, "b1", 146400, "e1@146400"]);
  assert.equal(inputIds(a1)[0], "G=B", "the way taken stays listed, first");
  assert.ok(inputIds(b1).includes("G=A"));
  assert.equal(s.notes.at(-1)[1], "Now: PB/b1");
  assert.deepEqual(r.syncChanges.map((c) => [c.at, c.sync.groups.G]), [[0, "A"], [72000, "B"]]);
  assert.ok(tl.time >= 4 * RATE);
});

test("a game input change is a history line naming who made it", () => {
  const s = sessionOf();
  const { r, command, to } = run(s);
  to(RATE);
  command({ type: "setState", group: "H", value: "X", by: "game" });
  command({ type: "setGameSync", groups: { H: "Y", J: "1" }, by: "input", input: ["H"] });
  command({ type: "setGameSync", groups: { H: "Z" }, by: "keep" });
  command({ type: "setGameSync", groups: { H: "Z" }, by: "start" });
  const lines = r.current().history.map((h) => h.text);
  // J was not among the listener's inputs; start commands write no line.
  assert.deepEqual(lines, [
    "Game · Group H None → Value X",
    "You set · Group H Value X → Value Y",
    "Kept start setting · Group H Value Y → Value Z",
  ]);
});

test("one gesture is one history line, updated as it goes", () => {
  const s = sessionOf();
  const { r, command, to } = run(s);
  to(RATE);
  command({ type: "setGameSync", parameters: { p: 1 }, by: "input", input: ["p"], gesture: 4 });
  command({ type: "setGameSync", parameters: { p: 2 }, by: "input", input: ["p"], gesture: 4 });
  command({ type: "setGameSync", parameters: { p: 3 }, by: "input", input: ["p"], gesture: 5 });
  const lines = r.current().history.map((h) => h.text);
  assert.equal(lines.length, 2);
  assert.deepEqual(lines, ["You set · Group p 0 → 2", "You set · Group p 2 → 3"]);
});

test("mark: a pick is valid for an option ever offered, and refused otherwise", () => {
  const s = sessionOf();
  const { r, to } = run(s);
  to(RATE);
  r.mark({ entry: 0, id: "G=C" });
  assert.deepEqual([r.entries[0].pick, r.entries[0].picked, r.entries[0].playedOut], ["G=C", true, false]);
  r.mark({ entry: 0, id: CONTINUE, resume: true });
  assert.deepEqual([r.entries[0].pick, r.entries[0].playedOut], [CONTINUE, true]);
  assert.throws(() => r.mark({ entry: 0, id: "G=Z" }), { message: INVALID });
  assert.throws(() => r.mark({ entry: 3, id: CONTINUE }), { message: INVALID });
});

test("pieces entering before the floor are not entries; layer counts are kept by index", () => {
  const s = sessionOf();
  const { r, to } = run(s, { floor: 1, layers: new Map([[0, { total: 2, audible: 1 }]]) });
  to(12 * RATE);
  assert.deepEqual(r.entries.map((e) => e.segmentId), ["a2"], "a1 entered at 0, before the floor");
  assert.deepEqual(r.entries[0].layers, { total: 2, audible: 1 }, "a2 is entry 0 here: the counts kept for index 0 are its");
  const t = run(sessionOf(), { layers: new Map([[0, { total: 2, audible: 1 }]]) });
  t.to(RATE);
  assert.deepEqual(t.r.entries[0].layers, { total: 2, audible: 1 });
});

test("secondsAt clamps to the piece", () => {
  const r = new Record(sessionOf());
  const e = { origin: 48000, duration: 2 };
  assert.deepEqual([r.secondsAt(e, 0), r.secondsAt(e, 72000), r.secondsAt(e, 10 * RATE)], [0, 0.5, 2]);
});

test("voice records follow the engine, and sounded lists what was heard in order", () => {
  const s = sessionOf();
  const { r, to } = run(s);
  to(12 * RATE);
  const heard = r.sounded(12 * RATE).filter((v) => !v.silent);
  assert.deepEqual(heard.map((v) => v.segment).filter((x) => x === "a1" || x === "a2"), ["a1", "a2"]);
  for (let i = 1; i < heard.length; i++) assert.ok(heard[i - 1].start <= heard[i].start);
  const [a1, a2] = r.entries;
  assert.equal(r.voice(a1.voice).segment, "a1");
  assert.equal(r.owner(a2.voice), a2);
  assert.ok(a1.records.size >= 1 && a2.records.size >= 1);
  // Voices that left the engine are final: listed whatever the end asked for.
  assert.deepEqual(r.sounded(0), [...r.done.values()].sort((a, b) => a.start - b.start));
  assert.ok(r.sounded(0).length < r.sounded(12 * RATE).length, "live voices only once they start before the end");
});
