// Saved Music Logic logs, version 2: the seed, the setup, the timeline's
// command log, the listener's picks and the little display data that cannot
// be derived again (layer counts). Loading re-simulates; this module only
// checks the file's structure, catalog ids, ordering and sizes.
//
// A log also names the game version it was recorded with (gameVersion),
// where that is known. That is for the reader's information only: a log
// from another version, or with no or an odd value there, loads all the same.
import { RATE } from "./music-engine.js";
import { INVALID } from "./music-session-record.js";

export const MAX_TEXT = 32 * 1024 * 1024,
  MAX_TIME = 24 * 3600 * RATE,
  MAX_COMMANDS = 100000,
  MAX_MARKS = 100000,
  MAX_LABEL = 100; // of a game version, as shown
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const string = (v) => typeof v === "string";
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const finite = Number.isFinite;
const bool = (v) => typeof v === "boolean";
const every = (v, check) => Array.isArray(v) && v.every(check);
const dictionary = (v, check) => object(v) && Object.values(v).every(check);
const sync = (v) => object(v) && dictionary(v.groups, string) && dictionary(v.parameters, finite);
const opt = (v, check) => v === undefined || check(v);
const time = (v) => count(v) && v <= MAX_TIME;

function check(condition) {
  if (!condition) throw Error(INVALID);
}

// What the status line adds for a log recorded with game version `recorded`
// when the music here is of version `here` (the log is re-simulated with
// this one's music, which may have changed). "" when they agree or either is
// unknown.
export function versionNote(recorded, here) {
  return recorded && here && recorded !== here ? "for other game version " + recorded : "";
}

export function writeLog(s) {
  return JSON.stringify(logData(s));
}

export function logData(s, commands = s.timeline.commands) {
  return {
    version: 2,
    ...(s.recorded && { gameVersion: s.recorded }),
    seed: s.seed,
    startEvent: s.startEvent,
    chosen: s.chosen,
    handoff: s.handoff,
    head: s.head,
    commands,
    marks: s.marks,
    layers: s.entries.filter((e) => e.layers).map((e) => [e.index, e.layers.total, e.layers.audible]),
  };
}

export function readLog(text, s) {
  if (typeof text !== "string" || text.length > MAX_TEXT) throw Error("The selected file is too large to be a Music Logic log.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Error("The selected file is not a JSON music log.");
  }
  if (object(data) && data.version === 1)
    throw Error("This Music Logic log was saved by an earlier version of the player and can no longer be opened.");
  const node = (id) => string(id) && Object.hasOwn(s.nodes, id);
  const event = (id) => node(id) && s.nodes[id].type === "CAkEvent";
  const values = (check) => (v) => dictionary(v, (x) => x === null || check(x));
  const draws = values => every(values, x => finite(x) && x >= 0 && x < 1);
  const playlistPick = p => object(p) && node(p.root) && node(p.target) && node(p.segment) && node(p.probe)
    && draws(p.draws) && draws(p.jumpDraws);
  const commands = {
    postEvent: (c) => event(c.event),
    setState: (c) => string(c.group) && (c.value === null || string(c.value)),
    setSwitch: (c) => string(c.group) && (c.value === null || string(c.value)),
    setParameter: (c) => string(c.parameter) && (c.value === null || finite(c.value)),
    resetParameter: (c) => string(c.parameter),
    setGameSync: (c) => opt(c.groups, values(string)) && opt(c.parameters, values(finite)) && opt(c.playlistPick, playlistPick),
    postTrigger: (c) => string(c.trigger),
    stopLane: (c) => node(c.root),
    stopAll: () => true,
  };
  const keys = {
    postEvent: ["event"],
    setState: ["group", "value"],
    setSwitch: ["group", "value"],
    setParameter: ["parameter", "value", "transitionMs", "curve", "bypass"],
    resetParameter: ["parameter", "transitionMs", "curve", "bypass"],
    setGameSync: ["groups", "parameters", "playlistPick"],
    postTrigger: ["trigger"],
    stopLane: ["root", "transitionMs", "curve"],
    stopAll: ["transitionMs", "curve"],
  };
  const meta = ["type", "at", "by", "input", "gesture", "entry", "option"];
  const command = (c) =>
    object(c) &&
    Object.hasOwn(commands, c.type) &&
    Object.keys(c).every((k) => meta.includes(k) || keys[c.type].includes(k)) &&
    time(c.at) &&
    commands[c.type](c) &&
    opt(c.transitionMs, v => finite(v) && v >= 0 && v <= MAX_TIME / RATE * 1000) && opt(c.curve, string) && opt(c.bypass, bool) &&
    opt(c.by, (b) => ["start", "keep", "input", "pick", "game"].includes(b)) &&
    opt(c.input, (v) => every(v, string)) &&
    opt(c.gesture, count) &&
    opt(c.entry, count) &&
    opt(c.option, string);
  check(
    object(data) &&
      data.version === 2 &&
      count(data.seed) &&
      data.seed <= 0xffffffff &&
      s.starts.some((e) => e.id === data.startEvent) &&
      sync(data.chosen) &&
      (data.handoff === null || (object(data.handoff) && time(data.handoff.at) && time(data.handoff.entered) &&
        data.handoff.at <= data.head && data.handoff.entered <= data.head)) &&
      time(data.head) &&
      Array.isArray(data.commands) &&
      data.commands.length > 0 &&
      data.commands.length <= MAX_COMMANDS &&
      data.commands.every(command) &&
      Array.isArray(data.marks) &&
      data.marks.length <= MAX_MARKS &&
      data.marks.every((m) => object(m) && time(m.at) && count(m.entry) && string(m.id) && opt(m.resume, bool)) &&
      Array.isArray(data.layers) && data.layers.length <= MAX_MARKS &&
      every(data.layers, (l) => Array.isArray(l) && l.length === 3 && l.every(count)),
  );
  const ordered = (list) => list.every((x, i) => i === 0 || list[i - 1].at <= x.at);
  check(ordered(data.commands) && ordered(data.marks) && data.commands[0].at === 0 && data.commands[0].by === "start");
  check(data.commands.at(-1).at <= data.head && (data.marks.at(-1)?.at ?? 0) <= data.head);
  // Never a reason to refuse a log: anything but a label is as good as none.
  const label = string(data.gameVersion) ? data.gameVersion.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL) : "";
  if (label) data.gameVersion = label;
  else delete data.gameVersion;
  return data;
}
