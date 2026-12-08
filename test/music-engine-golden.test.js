// Characterization of the music engine: varied runs driven like a host
// (small steps), every notification, voice list and snapshot along the way
// hashed. The hashes were recorded from the engine before its pure helpers
// moved out (music-engine-sync/-envelope/-gamesync.js); any drift in RNG
// draws, uid order, counts, rounding or state shape changes them.
// Recorded again since, each time for the scenarios a change of behaviour
// moved and no others:
//   - a change waits for what it plays before its sync point ("bridges",
//     "randomMarkers": their immediate changes to c1 play its pre-entry first);
//   - curves are applied as Wwise does, falling as rising ("bridges",
//     "bridgeFromNothing", "glideLinear": their fade-outs and falling glides;
//     "stops", "glideSlew": the same values to the last bit of rounding);
//   - a sounding piece's switch track changes sub-track ("busy").
// GOLDEN_PRINT=1 prints the current hashes.
//
// A hash says only that something moved, so each scenario also has a
// readable summary of the same run, recorded in golden/<scenario>.txt (one
// file per scenario: a change shows in a pull request under the name of the
// scenario it moved, as plain lines without quoting). Times are seconds to
// the millisecond. In time order, per lane (L1 the music, L2 the logic
// controller): lanes started, stopped (with when their tails end) or idle;
// each piece entered (segment, voice, role, target, its entry time; the
// logic lane's playlist repeats left out); each transition planned (from >
// target, sync type, cue, boundary, start and commit time, bridge, notes),
// cancelled (and why) or committed; stingers scheduled; switch tracks
// changing sub-track; logic cues fired. Then every voice that was committed
// with audio: when it starts and stops, where its fade-out begins, and
// "dropped" if it left the schedule before it started. Last, the counters
// (stats()). The summary is compared first, so a run that moved shows what
// moved as a diff of lines; the hash stays the authority: a summary that
// matches does not excuse a hash that does not.
// After an intended change of behaviour: read the summary diff, put the new
// hashes (GOLDEN_PRINT=1) in GOLDEN, then GOLDEN_RECORD=1 writes the
// summaries of the scenarios whose hash matches its recorded one, and
// refuses (fails, writing nothing for it) any scenario whose hash does not,
// so no summary is recorded from a run nobody vouched for.
// GOLDEN_RECORD=force writes them all regardless.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { MusicEngine, cueHash, fromSeconds as S, toSeconds } from "../public/music-engine.js";
import { EXIT, action, meter, rule, world } from "./helpers/music-fixtures.js";

const STEP = S(0.05);
const SUMMARIES = new URL("./golden/", import.meta.url);

function trace(tweak, commands, { seed = 1, until = 20, sync } = {}) {
  const w = world();
  tweak?.(w);
  const e = new MusicEngine({ ...w, seed });
  const out = [];
  const look = () => out.push({ t: e.time, voices: e.voices(), lanes: e.lanes(), sync: e.gameSync(), stats: e.stats() });
  e.command({ type: "postEvent", event: "START" });
  if (sync) e.command({ type: "setGameSync", groups: sync });
  out.push(e.take());
  look();
  const queue = commands.map(([at, c]) => ({ ...c, at: S(at) })).sort((a, b) => a.at - b.at);
  const end = S(until);
  let k = 0;
  while (e.time < end) {
    const to = Math.min(end, e.time + STEP);
    while (queue.length && queue[0].at <= to) {
      const c = queue.shift();
      out.push(e.advance(c.at));
      e.command(c);
      out.push(e.take());
    }
    out.push(e.advance(to));
    look();
    if (++k % 20 === 0) out.push(e.snapshot());
  }
  out.push(e.snapshot());
  return { hash: createHash("sha256").update(JSON.stringify(out)).digest("hex").slice(0, 32), summary: summarize(out) };
}

// The readable summary of a run (see the header): from what trace() hashed.
const sec = (t) => toSeconds(t).toFixed(3);
const looks = (out) => out.filter((x) => !Array.isArray(x) && "t" in x && "stats" in x);
// Where a voice's last fade to silence begins: its fadeOutAt, else the start
// of the falling ramp its gain points end with (a Stop's fade), if any.
function fadeStart(v) {
  if (v.fadeOutAt != null) return v.fadeOutAt;
  const p = v.points;
  let i = p.length - 1;
  while (i > 0 && !p[i][2] && p[i][1] < p[i - 1][1]) i--;
  return i < p.length - 1 ? p[i][0] : null;
}
function summarize(out) {
  const seen = looks(out);
  const logic = new Set(seen.flatMap((x) => x.lanes.filter((l) => !l.audible).map((l) => l.id)));
  const lines = [];
  const say = (n, text) => lines.push(`${sec(n.at)} ${n.lane} ${text}`);
  for (const n of out.filter(Array.isArray).flat()) {
    const to = n.target ?? "nothing";
    if (n.kind === "laneStarted") say(n, `started ${n.root}`);
    else if (n.kind === "laneStopped") say(n, `stopped, tails until ${sec(n.until)}`);
    else if (n.kind === "laneIdle") say(n, "idle");
    else if (n.kind === "nothingToPlay") say(n, `nothing to play for ${to}`);
    else if (n.kind === "pieceEntered" && !(logic.has(n.lane) && n.role === "playlist"))
      say(n, `entered ${n.segment} ${n.voice} ${n.role} of ${to} at ${sec(n.entryAt)}`);
    else if (n.kind === "transitionPlanned")
      say(
        n,
        `planned ${n.from ?? "nothing"} > ${to} ${n.sync}${n.cue ? " cue " + n.cue : ""}${n.fallback ? " fallback" : ""}` +
          ` boundary ${sec(n.boundary)} start ${sec(n.startAt)} commit ${sec(n.commitAt)}` +
          `${n.bridge ? " via " + n.bridge : ""}${n.notes.length ? " " + n.notes.join(" ") : ""}`,
      );
    else if (n.kind === "transitionCancelled") say(n, `cancelled > ${to} ${n.reason}`);
    else if (n.kind === "transitionCommitted") say(n, `committed > ${to} boundary ${sec(n.boundary)}`);
    else if (n.kind === "stingerScheduled") say(n, `stinger ${n.segment} ${n.voice} on ${n.host}`);
    else if (n.kind === "trackSwitched") say(n, `track ${n.track} of ${n.voice} to take ${n.take} at ${sec(n.switchAt)}`);
    else if (n.kind === "cueFired") say(n, `cue ${n.event}`);
  }
  const voices = new Map();
  for (const x of seen) {
    for (const v of x.voices) voices.set(v.id, { v, gone: null });
    const here = new Set(x.voices.map((v) => v.id));
    for (const [id, r] of voices) if (r.gone == null && !here.has(id)) r.gone = x.t;
  }
  for (const { v, gone } of voices.values()) {
    if (!v.committed || v.silent) continue;
    const fade = fadeStart(v);
    const end = gone != null && gone <= v.start ? ", dropped" : "";
    lines.push(`voice ${v.id} ${v.lane} ${v.segment} (${v.role}) ${sec(v.start)} to ${sec(v.stopAt)}${fade != null ? ", fading from " + sec(fade) : ""}${end}`);
  }
  const stats = Object.entries(seen.at(-1).stats);
  lines.push(`stats ${stats.length ? stats.map(([k, n]) => `${k}=${n}`).join(", ") : "none"}`);
  return lines;
}
const summaryFile = (name) => new URL(`${name}.txt`, SUMMARIES);
const recorded = (name) => (existsSync(summaryFile(name)) ? readFileSync(summaryFile(name), "utf8").split(/\r?\n/).filter(Boolean) : null);

const accent = (o = {}) => (w) => {
  w.nodes.PA.pStingers = { CAkStinger: { TriggerID: "accent", SegmentID: "d1", numSegmentLookAhead: "0", ...o } };
};
const bridge = (fadeIn, fadeOut, postExit = "1") => ({
  segmentID: "tr",
  fadeInParams: { transitionTime: String(fadeIn), iFadeOffset: "0", eFadeCurve: { label: "SCurve" } },
  fadeOutParams: { transitionTime: String(fadeOut), iFadeOffset: "-200", eFadeCurve: { label: "Log1" } },
  bPlayPreEntry: "1",
  bPlayPostExit: postExit,
});
const addBridge = (w) => {
  w.nodes.tr = { type: "CAkMusicSegment", AkMeterInfo: meter, parent: ["MUSIC"] };
  w.segments.set("tr", { ...w.segments.get("b1"), id: "tr", durationMs: 2000, markers: { AkMusicMarkerWwise: [{ id: EXIT, fPosition: "1500" }] } });
};
const marks = (w, id, names) =>
  w.segments.get(id).markers.AkMusicMarkerWwise.push(...names.map(([name, at], i) => ({ id: id + "x" + i, pMarkerName: name, fPosition: String(at) })));
const driven = (ramp) => (w) => {
  w.nodes.START.actions = w.nodes.START.actions.filter((a) => a !== "s2");
  w.settings.switchGroups = { I: { parameter: "P", points: [[0, "Low"], [30, "Mid"], [50, "High"], [80, "Top"]] } };
  w.settings.parameters = { P: 0 };
  if (ramp) w.settings.ramps = { P: ramp };
};
const G = (v) => ({ type: "setState", group: "G", value: v });
const P = (value, o = {}) => ({ type: "setParameter", parameter: "P", value, ...o });

const scenarios = {
  busy: [
    (w) => {
      accent({ SyncPlayAt: { label: "NextBeat" }, DontRepeatTime: "500" })(w);
      w.nodes.PB.pStingers = w.nodes.PA.pStingers;
      w.nodes.tb1 = { SwitchParams: { uGroupID: "S", uDefaultSwitch: "s0", arSwitchAssoc: ["s0", "s1"] } };
      w.settings.switchGroups = { S: { parameter: "fps", points: [[0, "s0"], [15, "s1"]] } };
      w.settings.ramps = { fps: { type: "FilteringOverTime", up: 2, down: 1 } };
    },
    [
      [1.2, { type: "setSwitch", group: "I", value: "High" }],
      [2.0, { type: "postTrigger", trigger: "accent" }],
      [5.6, { type: "postTrigger", trigger: "accent" }],
      [9.0, { type: "setParameter", parameter: "fps", value: 30 }],
      [12.0, G("R")],
      [12.02, G("D")],
      [20.0, G("C")],
      [21.0, { type: "resetParameter", parameter: "fps" }],
      [35.0, { type: "stopLane", root: "MUSIC", transitionMs: 3000 }],
    ],
    { seed: 3, until: 40 },
  ],
  random: [null, [[13, G("A")], [14.3, G("R")]], { seed: 7, sync: { G: "R" }, until: 30 }],
  playlistFade: [
    (w) => {
      const r = rule("a2", "ExitMarker", { fadeOut: 500, fadeIn: 500 });
      r.AkMusicTransSrcRule.iFadeOffset = "500";
      r.AkMusicTransDstRule.iFadeOffset = "-500";
      r.AkMusicTransDstRule.eFadeCurve = { label: "Exp3" };
      w.nodes.PA.pRules = { AkMusicTransitionRule: r };
    },
    [],
    { until: 12 },
  ],
  earlyFade: [
    (w) => {
      const r = rule("a2", "ExitMarker", { fadeOut: 2000 });
      r.AkMusicTransSrcRule.iFadeOffset = "-1000";
      w.nodes.PA.pRules = { AkMusicTransitionRule: r };
    },
    [],
    { until: 12 },
  ],
  gridFade: [
    (w) => {
      const r = rule("PB", "NextGrid", { fadeOut: 2000, fadeIn: 700 });
      r.AkMusicTransSrcRule.iFadeOffset = "2000";
      r.AkMusicTransDstRule.iFadeOffset = "-300";
      w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = r;
    },
    [[3.2, G("B")], [6.1, G("A")], [6.15, G("C")]],
    { until: 16 },
  ],
  noPostExit: [(w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[1].AkMusicTransSrcRule.bPlayPostExit = "0"), [[3.2, G("C")]], { until: 14 }],
  stops: [
    (w) => {
      w.nodes.FADE = { type: "CAkEvent", actions: ["sf"] };
      w.nodes.sf = action("CAkActionStop", { idExt: "MUSIC", eFadeCurve: { label: "SCurve" } });
      w.nodes.sf.pProps = { AkPropBundle: [{ pID: { label: "TransitionTime" }, pValue: "2000" }] };
    },
    [
      [3, { type: "postEvent", event: "FADE" }],
      [6, { type: "postEvent", event: "START" }],
      [8.5, { type: "stopAll", transitionMs: 500, curve: "Log2" }],
      [9.5, { type: "postEvent", event: "START" }],
      [10.5, { type: "stopLane", root: "CTRL" }],
    ],
    { until: 13 },
  ],
  nothing: [
    (w) => {
      w.nodes.MUSIC.AkDecisionTree.pNodes.Node.pNodes.Node.push({ key: "N", audioNodeId: "0" });
      const out = rule("0", "NextBar", { fadeOut: 2000 });
      out.AkMusicTransSrcRule.iFadeOffset = "2000";
      const back = rule("-1", "NextBar", { fadeIn: 1000 });
      back.srcID = "0";
      w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(out, back);
    },
    [[3.2, G("N")], [6, G("A")], [9, G("N")], [9.1, G("B")]],
    { until: 14 },
  ],
  bridges: [
    (w) => {
      addBridge(w);
      const r = rule("PB", "NextBar");
      r.AllocTransObjectFlag = "1";
      r.AkMusicTransitionObject = bridge(500, 400);
      w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = r;
      w.nodes.MUSIC.pRules.AkMusicTransitionRule[1] = rule("PC", "Immediate");
      const m = rule("PD", "Immediate");
      m.AllocTransObjectFlag = "1";
      m.AkMusicTransitionObject = { segmentID: "nope" };
      w.nodes.MUSIC.pRules.AkMusicTransitionRule[2] = m;
    },
    [[3.2, G("B")], [6.0, G("C")], [8.0, G("B")], [11.5, G("D")]],
    { until: 16 },
  ],
  bridgeFromNothing: [
    (w) => {
      addBridge(w);
      const r = rule("PB", "ExitMarker", { fadeIn: 300 });
      r.srcID = "0";
      r.AllocTransObjectFlag = "1";
      r.AkMusicTransitionObject = bridge(200, 300, "0");
      w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(r);
    },
    [],
    { sync: { G: "B" }, until: 6 },
  ],
  syncTypes: [
    (w) => {
      w.nodes.MUSIC.pRules.AkMusicTransitionRule = [
        rule("PB", "NextMarker", { filter: cueHash("ToHigher") }),
        rule("PR", "Immediate"),
        rule("PF", "NextBeat"),
        rule("PG", "NextGrid"),
        rule("PA", "NextMarker"),
        rule("PC", "EntryMarker"),
        rule("PD", "Bogus"),
      ];
    },
    [[1.1, G("B")], [3.3, G("F")], [5.2, G("K")], [7.7, G("R")], [9.1, G("C")], [12.4, G("D")], [15.6, G("B")], [18.2, G("A")]],
    { until: 26 },
  ],
  userMarkerFallback: [(w) => (w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "NextUserMarker", { filter: cueHash("ToLower") })), [[3.2, G("B")]], { until: 32 }],
  sameTime: [
    (w) => {
      w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = rule("PB", "NextBar", { entry: "SameTime" });
      w.nodes.MUSIC.pRules.AkMusicTransitionRule[1] = rule("PC", "Immediate", { entry: "SameTime" });
      w.nodes.MUSIC.pRules.AkMusicTransitionRule[2] = rule("PD", "ExitMarker", { entry: "SameTime" });
    },
    [[3.2, G("B")], [6, G("C")], [6.6, G("D")]],
    { until: 18 },
  ],
  lastExit: [
    (w) => {
      w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PA", "Immediate", { entry: "LastExitTime" }));
      w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PC", "NextGrid", { entry: "LastExitTime" }));
    },
    [[3.2, G("B")], [6, G("A")], [7.3, G("C")], [9.4, G("A")]],
    { until: 14 },
  ],
  randomMarkers: [
    (w) => {
      marks(w, "d1", [["ToLower", 1000], ["ToHigher", 2000], ["Other", 3000], ["X", 7000]]);
      marks(w, "b1", [["ToHigher", 1500], ["X", 2500]]);
      const r = rule("PD", "NextUserMarker", { filter: cueHash("ToHigher"), entry: "RandomUserMarker" });
      r.AkMusicTransDstRule.bDestMatchSourceCueName = "1";
      w.nodes.MUSIC.pRules.AkMusicTransitionRule[2] = r;
      const b = rule("PB", "Immediate", { entry: "RandomMarker" });
      b.AkMusicTransDstRule.uCueFilterHash = cueHash("X");
      w.nodes.MUSIC.pRules.AkMusicTransitionRule[0] = b;
      w.nodes.MUSIC.pRules.AkMusicTransitionRule[1] = rule("PC", "Immediate", { entry: "RandomUserMarker" });
      w.nodes.MUSIC.pRules.AkMusicTransitionRule.push(rule("PF", "Immediate", { entry: "Weird" }));
    },
    [[3.2, G("D")], [5, G("B")], [6.1, G("C")], [7.2, G("F")], [8.4, G("B")], [9.3, G("D")]],
    { until: 16 },
  ],
  stingers: [
    (w) => {
      marks(w, "a2", [["Accent", 2000]]);
      accent({ SyncPlayAt: { label: "NextUserMarker" }, uCueFilterHash: cueHash("Accent"), numSegmentLookAhead: "1", DontRepeatTime: "1000" })(w);
      w.nodes.PB.pStingers = { CAkStinger: { TriggerID: "accent", SegmentID: "d1", numSegmentLookAhead: "0", SyncPlayAt: { label: "NextGrid" }, DontRepeatTime: "3000" } };
      w.nodes.PC.pStingers = { CAkStinger: { TriggerID: "accent", SegmentID: "nope" } };
    },
    [
      [5, { type: "postTrigger", trigger: "accent" }],
      [5.2, { type: "postTrigger", trigger: "accent" }],
      [5.5, G("B")],
      [12, { type: "postTrigger", trigger: "accent" }],
      [12.1, { type: "postTrigger", trigger: "accent" }],
      [15.5, { type: "postTrigger", trigger: "accent" }],
      [16, G("C")],
      [17, { type: "postTrigger", trigger: "accent" }],
    ],
    { until: 22 },
  ],
  glideLinear: [
    driven(),
    [
      [1.2, P(100, { transitionMs: 1000 })],
      [1.5, P(20, { transitionMs: 500, curve: "SCurve" })],
      [1.7, P(20, { transitionMs: 800 })],
      [3, P(90, { transitionMs: 2000, curve: "Exp1" })],
      [3.5, { type: "resetParameter", parameter: "P", transitionMs: 1000, curve: "Log3" }],
      [3.6, { type: "resetParameter", parameter: "P", bypass: true }],
      [4, P(60, { bypass: true })],
      [4, P(60, { bypass: true })],
      [5, { type: "setGameSync", groups: { G: "B", H: "" }, parameters: { P: 10, Q: 4 } }],
      [5.5, { type: "setGameSync", parameters: { P: null, Q: null } }],
    ],
    { until: 9 },
  ],
  glideSlew: [
    driven({ type: "SlewRate", up: 100, down: 40 }),
    [[1.2, P(100)], [1.6, P(10)], [2.4, P(55, { bypass: true })], [3, { type: "resetParameter", parameter: "P" }], [6, P(85)]],
    { until: 9 },
  ],
  glideFilter: [
    driven({ type: "FilteringOverTime", up: 2, down: 1 }),
    [[1.2, P(100)], [2.0, P(40)], [2.5, P(40)], [3.0, P(90, { transitionMs: 300 })], [5, { type: "resetParameter", parameter: "P" }]],
    { until: 10 },
  ],
  glideAction: [
    (w) => {
      driven()(w);
      w.nodes.UP = { type: "CAkEvent", actions: ["up", "dn"] };
      w.nodes.up = action("CAkActionSetGameParameter", { idExt: "P", eValueMeaning: { label: "Independent" }, base: "100", eFadeCurve: { label: "Linear" } });
      w.nodes.up.pProps = { AkPropBundle: [{ pID: { label: "TransitionTime" }, pValue: "1000" }] };
      w.nodes.dn = action("CAkActionSetGameParameter", { idExt: "P", eValueMeaning: { label: "Independent" }, base: "20", eFadeCurve: { label: "Linear" } });
      w.nodes.dn.pProps = { AkPropBundle: [{ pID: { label: "TransitionTime" }, pValue: "500" }, { pID: { label: "DelayTime" }, pValue: "1500" }] };
    },
    [[1.2, { type: "postEvent", event: "UP" }], [4, { type: "postEvent", event: "UP" }]],
    { until: 8 },
  ],
};

const GOLDEN = {
  busy: "97a1d0d7500e1f1ad3d27685f639ce54",
  random: "2e81dc27088b9a5283dfcb1b7f0fc9a5",
  playlistFade: "797adc40be97fb923cc7504e444c49ed",
  earlyFade: "ab759ddc0caa03164bf64c7e134171d7",
  gridFade: "6fde0d0af52bcb58a20a87e3569a6e9e",
  noPostExit: "e1663c4d0503d2890d7544fb05d3ab56",
  stops: "a6ef0e56b838c9fe59841a593e893d39",
  nothing: "0506d7c31ae260c537b49039ca187828",
  bridges: "f773ba2f064b8bd0190ab6680f73a9f0",
  bridgeFromNothing: "15790cd9af4d0898fd2769b60f2d59fa",
  syncTypes: "4f1c215acdca33f66b6268c9bd37438e",
  userMarkerFallback: "d289e18d3af4a69b0930ac67378ff7b6",
  sameTime: "d80bdd037772c80652abc0bda63d1081",
  lastExit: "e6b5569d39e92a6299703c9fc1f44006",
  randomMarkers: "01e307c3daffe17cff9152973912872e",
  stingers: "b4e56238cd30bcf2bc89c66ded7ae655",
  glideLinear: "2583f3e3b785a60467a79286b8f17037",
  glideSlew: "81eb186cdfc8678f99584edf92e2256e",
  glideFilter: "1072f5a9a16dfb45bd2bf5609223c2ca",
  glideAction: "3807510e8b3efcbb00a5139a96d9e314",
};

test("engine runs are bit-identical to the recorded characterization", async (t) => {
  const got = Object.fromEntries(Object.entries(scenarios).map(([name, [tweak, cmds, o]]) => [name, trace(tweak, cmds, o)]));
  if (process.env.GOLDEN_PRINT) console.log(JSON.stringify(Object.fromEntries(Object.entries(got).map(([name, r]) => [name, r.hash])), null, 2));
  const record = process.env.GOLDEN_RECORD;
  for (const [name, { hash, summary }] of Object.entries(got)) {
    await t.test(name, () => {
      if (record && record !== "force") assert.equal(hash, GOLDEN[name], `${name}: hash moved, summary not recorded (GOLDEN_RECORD=force records it anyway)`);
      if (record) {
        mkdirSync(SUMMARIES, { recursive: true });
        writeFileSync(summaryFile(name), summary.join("\n") + "\n");
      }
      const was = recorded(name);
      if (was) assert.deepEqual(summary, was);
      assert.equal(hash, GOLDEN[name], `${name}: hash moved${was ? " though the summary did not" : ""}`);
      assert.ok(was, `${name}: no recorded summary (GOLDEN_RECORD=1 records it)`);
    });
  }
});

test("a characterization trace is reproducible", () => {
  const [tweak, cmds, o] = scenarios.busy;
  assert.deepEqual(trace(tweak, cmds, o), trace(tweak, cmds, o));
});
