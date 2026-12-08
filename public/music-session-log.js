// Saved Music Logic logs, version 2: the seed, the setup, the timeline's
// command log, the listener's picks and the little display data that cannot
// be derived again (layer counts). Loading re-simulates; this module only
// checks the file's structure, catalog ids, ordering and sizes.
//
// A log also names the game version it was recorded with (gameVersion),
// where that is known, and the revision of the engine's timing rules it was
// recorded by (engine: REVISION in music-engine.js). That is for the reader's
// information only: a log from another version or other rules, or with no or
// an odd value there, loads all the same.
//
// A log lists the listener's events the music depends on (required: [{
// command, input?, as } | { mark, as }], places in its commands and marks; as
// "open" or "locked", music-session-needs.js), for whoever reads the file. It
// is derived, so loading ignores it, and a log without it, or with one that
// does not fit, loads all the same. It sits at the top level, which players
// that predate it already let through (they refuse unknown keys on commands).
//
// A Continue an input change logged as it took the place of a Finish (its
// mark `carried: true`) belongs to that change. A log says so of its marks
// (carries: true); in one from before that, the Continues an input change
// carried are told as they were then, by an input change logged at the same
// time. Such a mark also names the change (`command`: its place in the
// commands), which tells it from another input change at the same moment; a
// mark without it, or naming no input change of its time, is told by time
// (music-session-remove.js). Players that predate the field let it through.
//
// Times in a log are absolute: each command's and pick's `at`, the end of the
// log (head) and a Library handoff ({ at, entered, segment }: where its piece's
// audio starts, where the piece enters, and which piece it is). Replayed with
// other music data or other timing rules the same commands can put pieces
// elsewhere. Loading then moves only what describes the replay rather than
// the listener's actions: the end of the log goes where the replay ends (at a
// Finish) and the handoff to where its piece now comes up
// (music-session-undo.js). Commands and picks are never re-timed relative to
// the pieces: a log means its commands at their times, and moving them would
// change what a replay means.
import { RATE, REVISION } from "./music-engine.js";
import { CONTINUE, FINISH, INVALID } from "./music-session-record.js";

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

// What readLog says of a file it refuses.
const TOO_LARGE = "The selected file is too large to be a Music Logic log.",
  NOT_JSON = "The selected file is not a JSON music log.",
  TOO_OLD = "This Music Logic log was saved by an earlier version of the player and can no longer be opened.";
// Whether `e` refuses a log: not one this player can load (readLog), or
// one that does not replay here (INVALID), rather than loading going wrong.
export const refused = (e) => [INVALID, TOO_LARGE, NOT_JSON, TOO_OLD].includes(e?.message);

function check(condition) {
  if (!condition) throw Error(INVALID);
}

// What the status line adds for a log recorded with game version `recorded`
// when the music here is of version `here`, and by the engine's timing rules
// `rules` (the log's `engine`; null for a log that predates the field) when
// these are REVISION: the log is re-simulated with this one's music and
// rules, so it may play differently. The game version counts where both are
// known; rules not given count as these. "" when nothing differs.
export function versionNote(recorded, here, rules = REVISION) {
  const game = recorded && here && recorded !== here,
    engine = rules !== REVISION;
  if (game) return "for other game version " + recorded + (engine ? " and engine rules" : "");
  return engine ? "for other engine rules" : "";
}

export function writeLog(s) {
  return JSON.stringify(logData(s));
}

// `required`: false leaves out what the music depends on (undo's states).
export function logData(s, commands = s.timeline.commands, { required: need = true } = {}) {
  const required = need ? s.record?.required?.(s.marks) : null;
  return {
    version: 2,
    ...(s.recorded && { gameVersion: s.recorded }),
    ...(s.rules != null && { engine: s.rules }),
    seed: s.seed,
    startEvent: s.startEvent,
    chosen: s.chosen,
    handoff: s.handoff,
    head: s.head,
    commands,
    marks: s.marks,
    carries: true,
    layers: s.entries.filter((e) => e.layers).map((e) => [e.index, e.layers.total, e.layers.audible]),
    ...(required && { required }),
  };
}

export function readLog(text, s) {
  if (typeof text !== "string" || text.length > MAX_TEXT) throw Error(TOO_LARGE);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Error(NOT_JSON);
  }
  if (object(data) && data.version === 1)
    throw Error(TOO_OLD);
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
      data.marks.every((m) => object(m) && time(m.at) && count(m.entry) && string(m.id) && opt(m.resume, bool) &&
        opt(m.carried, (v) => v === true && m.id === CONTINUE)) &&
      opt(data.carries, bool) &&
      Array.isArray(data.layers) && data.layers.length <= MAX_MARKS &&
      every(data.layers, (l) => Array.isArray(l) && l.length === 3 && l.every(count)),
  );
  const ordered = (list) => list.every((x, i) => i === 0 || list[i - 1].at <= x.at);
  check(ordered(data.commands) && ordered(data.marks) && data.commands[0].at === 0 && data.commands[0].by === "start");
  check(data.commands.at(-1).at <= data.head && (data.marks.at(-1)?.at ?? 0) <= data.head);
  if (!data.carries) {
    const inputs = new Set(data.commands.filter((c) => c.by === "input").map((c) => c.at)),
      last = new Map(); // entry → its last mark's option
    for (const m of data.marks) {
      if (m.id === CONTINUE && last.get(m.entry) === FINISH && inputs.has(m.at)) m.carried = true;
      last.set(m.entry, m.id);
    }
    data.carries = true;
  }
  // Nor is a carried Continue's command: one that is no place in the log is
  // as good as none.
  for (const m of data.marks)
    if (m.command !== undefined && !(m.carried && count(m.command) && m.command < data.commands.length)) delete m.command;
  // Never a reason to refuse a log: anything but a label is as good as none.
  const label = string(data.gameVersion) ? data.gameVersion.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL) : "";
  if (label) data.gameVersion = label;
  else delete data.gameVersion;
  if (!(Number.isSafeInteger(data.engine) && data.engine > 0)) delete data.engine;
  // Nor is a handoff's piece: one not in this music data is as good as none.
  if (data.handoff && !(string(data.handoff.segment) && s.segments?.has(data.handoff.segment))) delete data.handoff.segment;
  // Nor are the marks of what the music depends on: loading derives them again.
  const need = (x) =>
    object(x) && ["open", "locked"].includes(x.as) &&
    (count(x.command) ? x.command < data.commands.length && x.mark === undefined && opt(x.input, string) : count(x.mark) && x.mark < data.marks.length && x.input === undefined);
  if (data.required !== undefined && !(every(data.required, need) && data.required.length <= MAX_COMMANDS + MAX_MARKS)) delete data.required;
  return data;
}
