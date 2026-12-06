const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const string = (v) => typeof v === "string";
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const finite = Number.isFinite;
const takes = (v) => v === null || dictionary(v, string);
const every = (v, check) => Array.isArray(v) && v.every(check);
const pairs = (v, check) => every(v, (p) =>
  Array.isArray(p) && p.length === 2 && string(p[0]) && check(p[1]));
const dictionary = (v, check) => object(v) && Object.values(v).every(check);
const sync = (v) => object(v) && dictionary(v.groups, string) && dictionary(v.parameters, finite);

function check(condition) {
  if (!condition) throw Error("Invalid or incompatible Music Logic log.");
}

const MAX_CURSOR_COUNT = 10000;

// Checkpoint references are resolved before replacing the open session.
function validController(points, c, entryIndex) {
  if (points === undefined) return true;
  const node = (id) => string(id) && Object.hasOwn(c.nodes, id);
  const segment = (id) => c.segments.has(id);
  const cursor = (v) => v == null || (object(v) && object(v.spec) && node(v.spec.target)
    && string(v.spec.key) && count(v.count) && v.count <= MAX_CURSOR_COUNT);
  function lane(s) {
    if (!object(s) || !node(s.root) || !Array.isArray(s.items)) return false;
    if ((s.lastExits !== undefined && !pairs(s.lastExits, finite))
      || (s.stingerUntil !== undefined && !pairs(s.stingerUntil, finite))) return false;
    const ids = new Set(s.items.map((i) => i?.id));
    const ref = (id) => id == null || ids.has(id);
    if (ids.size !== s.items.length || !every(s.active, (id) => ids.has(id))
      || ![s.cur, s.next, s.finish, s.bridge].every(ref)
      || !cursor(s.cursor) || !every(s.ahead, segment)
      || !every(s.steps, (step) => object(step) && pairs(step.values, string))
      || (s.floating && !(segment(s.floating.segment) && takes(s.floating.takes)))) return false;
    if (!s.items.every((i) => object(i) && count(i.id) && segment(i.segment)
      && takes(i.takes) && (i.then == null || count(i.then)) && (i.entryIndex == null ||
        (count(i.entryIndex) && i.entryIndex <= entryIndex))
      && [i.origin, i.start, i.stop, i.entryAt].every(finite)
      && every(i.cues, (q) => object(q) && finite(q.at) && string(q.eventId))
      && every(i.points, (p) => Array.isArray(p) && finite(p[0]) && finite(p[1])))) return false;
    const p = s.pending;
    return p == null || (object(p) && cursor(p.cursor) && ref(p.source)
      && (p.sync == null || string(p.sync))
      && (p.historyIndex == null || p.historyIndex === -1 || count(p.historyIndex))
      && finite(p.boundary) && finite(p.start) && every(p.items, (id) => ids.has(id))
      && (!p.target || (node(p.target) && segment(p.dest) && node(p.ruleSource)
        && segment(p.ruleDest) && p.items.length > 0))
      && (!p.bridge || (Boolean(p.target) && segment(p.bridge) && p.items.length === 2)));
  }
  return every(points, (p) => object(p) && finite(p.at) && object(p.state)
    && pairs(p.state.sequences, count) && every(p.state.lanes, lane)
    && new Set(p.state.lanes.map((l) => l.root)).size === p.state.lanes.length
    && every(p.state.delayed, (d) => object(d) && finite(d.due) && string(d.source)
      && object(d.effect) && string(d.effect.id) && string(d.effect.kind)));
}

export function saveMusicLog(c) {
  return JSON.stringify({
    version: 1, startEvent: c.startEvent, mode: c.mode, seed: c.seed, chosen: c.chosen,
    entries: c.entries.map((e) => ({
      segmentId: e.segmentId, name: e.name, path: e.path, target: e.target,
      duration: e.duration, entry: e.entry, exit: e.exit, gap: e.gap, endPos: e.endPos,
      layers: e.layers ?? c.layersOf(e.main), repeats: e.repeats, picked: e.picked,
      selected: e.selected, options: e.options, choices: [...e.choices],
      controller: e.controller, changes: e.changes, heardTo: e.heardTo, pickedAt: e.pickedAt, history: e.history, record: e.record, records: [...e.records],
    })),
  });
}

export function readMusicLog(text, c) {
  let data;
  try { data = JSON.parse(text); }
  catch { throw Error("The selected file is not a JSON music log."); }
  check(object(data) && data.version === 1 && ["wait", "auto"].includes(data.mode)
    && count(data.seed) && data.seed <= 0xffffffff && sync(data.chosen)
    && c.starts.some((s) => s.id === data.startEvent)
    && Array.isArray(data.entries) && data.entries.length);
  const segment = (id) => c.segments.has(id);
  const node = (id) => string(id) && Object.hasOwn(c.nodes, id);
  const entries = data.entries.map((e, index) => {
    check(object(e) && segment(e.segmentId) && node(e.target) && string(e.name)
      && every(e.path, string) && [e.duration, e.entry, e.exit, e.gap].every(finite)
      && e.duration >= 0 && (e.endPos == null || finite(e.endPos))
      && validController(e.controller, c, index)
      && (e.heardTo === undefined || finite(e.heardTo))
      && (e.pickedAt === undefined || finite(e.pickedAt))
      && (e.changes === undefined || every(e.changes, (p) => object(p) && finite(p.at) && sync(p.sync)))
      && (e.history === undefined || every(e.history, (line) => object(line)
        && finite(line.at) && string(line.text) && (line.when == null || finite(line.when))))
      && every(e.options, (o) => object(o) && string(o.id) && string(o.label) && string(o.detail)
        && (o.status === undefined || string(o.status)))
      && (e.selected === null || e.options.some((o) => o.id === e.selected))
      && typeof e.picked === "boolean" && object(e.layers)
      && count(e.layers.total) && count(e.layers.audible)
      && pairs(e.choices, (v) => object(v) && node(v.target) && pairs(v.changes, string)));
    const r = e.record;
    check(object(r) && sync(r.sync) && pairs(r.sequences, count) && node(r.target)
      && every(r.steps, (s) => object(s) && node(s.container) && node(s.child) && pairs(s.values, string))
      && every(r.ahead, segment) && takes(r.takes)
      && (r.cursor === null || (object(r.cursor) && object(r.cursor.spec)
        && node(r.cursor.spec.target) && string(r.cursor.spec.key) && count(r.cursor.count)
        && r.cursor.count <= MAX_CURSOR_COUNT)));
    check(pairs(e.records, (v) => object(v) && segment(v.segmentId) && sync(v.sync) && takes(v.takes)
      && [v.rel, v.offset, v.stop].every(finite) && every(v.points, (p) =>
        Array.isArray(p) && finite(p[0]) && finite(p[1]))));
    const choices = new Map(e.choices);
    check(e.options.some((o) => o.id === "carry") && e.options.every((o) =>
      o.id === "carry" || o.id === "finish" || choices.has(o.id)));
    const records = new Map(e.records);
    check(records.get("main")?.segmentId === e.segmentId);
    return {
      id: "e" + (c.uid + index + 1), index, segmentId: e.segmentId, target: e.target,
      name: e.name, path: e.path, duration: e.duration, entry: e.entry, exit: e.exit,
      gap: e.gap, endPos: e.endPos, layers: e.layers, repeats: e.repeats,
      picked: e.picked, selected: e.selected, options: e.options,
      controller: e.controller, changes: e.changes, heardTo: e.heardTo, pickedAt: e.pickedAt, history: e.history, choices, record: r, records,
    };
  });
  return { ...data, entries };
}
