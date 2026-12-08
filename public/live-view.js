import { segmented } from "./ui/choices.js";
import { seekBar } from "./ui/seek-bar.js";
import { parameterSlider } from "./ui/parameter-slider.js";
import { el, button, clock, typingTarget, setText, toggle } from "./ui.js";
import { createOptionsWindow } from "./live-options.js";
import { prefs } from "./prefs.js";

// Music Logic: an audio log. A transport on top, the log below it (newest
// track first, each with its own seek bar and the choice for what follows),
// and the initial conditions at the bottom. The app calls
// update(snapshot) many times a second; nodes are kept per entry and patched
// in place, and a new entry is inserted at the top without touching the rest.

// When a change made under Game Inputs takes effect.
const TIMINGS = [
  ["now", "At once", "The input changes now; the music moves when its transition allows"],
  ["beat", "Next beat", "Target the next beat (the next count in 1-2-3-4 in 4/4). The game's transition rule can make the music change later."],
  ["bar", "Next bar", "Target beat 1 of the next measure. The game's transition rule can make the music change later."],
  ["last", "Last decision point", "The piece plays on; the change is made in time for its last decision point"],
];

// ── Pure helpers (unit-tested) ─────────────────────────────────────────

// Number key → option index, or -1.
export const optionIndex = (key, count) =>
  /^[1-9]$/.test(key) && Number(key) <= count ? Number(key) - 1 : -1;

// True when a keypress belongs to a form control, not to the choice keys.
export { typingTarget };

// Ctrl/Cmd+Z undoes; Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y redo. "" for any other key.
export const historyKey = (ev) => {
  if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return "";
  const key = String(ev.key).toLowerCase();
  if (key === "z") return ev.shiftKey ? "redo" : "undo";
  return key === "y" && !ev.shiftKey ? "redo" : "";
};

export const fraction = (position, duration) =>
  duration > 0 ? Math.min(1, Math.max(0, position / duration)) : 0;

// What the main button says and which handler it calls in each phase.
export const playAction = (phase) =>
  phase === "setup"
    ? { text: "▶ Play", handler: "onBegin", title: "Begin" }
    : phase === "playing"
      ? { text: "❚❚ Pause", handler: "onPlayPause", title: "Pause (Space)" }
      : { text: "▶ Play", handler: "onPlayPause", title: "Play (Space)" };

// What the top bar's buttons and title show for a snapshot.
export function liveTransportModel(s) {
  const action = playAction(s.phase);
  const c = s.current;
  return {
    playText: s.starting ? "Loading" : action.text,
    playTitle: s.starting ? "Starting playback" : action.title,
    playLoading: !!s.starting,
    playDisabled: !!s.starting,
    stopDisabled: !s.starting && (s.phase === "setup" || s.phase === "stopped"),
    resetDisabled: !s.entries.length,
    undoDisabled: !s.canUndo,
    redoDisabled: !s.canRedo,
    saveDisabled: !s.entries.length,
    loadDisabled: !!s.busy,
    downloadDisabled: !s.canDownload || !!s.busy,
    downloadText: s.busy ?? "↓ Export mix",
    title: c?.name ?? "Music Logic",
    titleTip: c?.name ?? "",
    kicker: c ? "#" + (c.index + 1) + " of " + s.entries.length : "",
    seekDisabled: !c,
  };
}

// What a keypress on the document does, or null to let it through. The
// caller has already ruled out an open dialog and a hidden view. Returns
// { type: "history", handler }, { type: "play", handler } (handler null
// while playback is starting), { type: "ways", show } or
// { type: "choose", index, id, when }; each one is preventDefault-ed.
export function liveKeyAction(ev, snap, ways) {
  // A control that handled the key itself (a role=button readout) keeps it.
  if (!snap || ev.defaultPrevented || typingTarget(ev.target)) return null;
  const history = historyKey(ev);
  if (history) return { type: "history", handler: history === "undo" ? "onUndo" : "onRedo" };
  if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat) return null;
  if (ev.code === "Space") {
    if (["BUTTON", "INPUT", "SUMMARY"].includes(ev.target?.tagName)) return null;
    return { type: "play", handler: snap.starting ? null : playAction(snap.phase).handler };
  }
  const index = currentIndex(snap.entries);
  const e = snap.entries[index];
  if (!e) return null;
  if (ev.key === "w" || ev.key === "W")
    return { type: "ways", show: !(ways.open && ways.pinned == null) };
  const i = optionIndex(ev.key, e.options.length);
  if (i < 0) return null;
  const o = e.options[i];
  return { type: "choose", index, id: o.id, when: o.kind === "input" ? ways.when : "soon" };
}

export const layersLabel = (layers) =>
  layers?.total ? layers.audible + "/" + layers.total + " layers" : "";

export { timeLabel } from "./ui/seek-bar.js";

// Entries newest first, each with its index in the snapshot (oldest first).
export const newestFirst = (entries) =>
  entries.map((entry, index) => ({ entry, index })).reverse();

// The predicted next track, shown above the log where the log ends with the
// entry playing. Further back the next track is no prediction: it is the
// entry above. Null where there is none to show.
export const predictedNext = (s) =>
  s.current && s.nextTrackName && s.current.index === s.entries.length - 1 ? s.nextTrackName : null;

// Structural key of an entry's choice buttons.
export const optionsKey = (options) =>
  JSON.stringify(options.map((o) => [o.id, o.label, o.detail, o.key]));

// Index of the entry the number keys act on, or -1.
export const currentIndex = (entries) =>
  entries.findIndex((e) => e.state === "current");

// What an entry's row shows of its options: Continue and Finish as buttons
// (with their number keys while it is the piece playing, the one the keys
// act on), how many changes of game input the "Where next"
// window lists, and the one picked, if any.
export function rowOptions(e) {
  const quick = [],
    inputs = [];
  const keyed = e.state === "current";
  e.options.forEach((o, i) =>
    (o.kind === "input" ? inputs : quick).push({ ...o, key: keyed && i < 9 ? i + 1 : 0 }),
  );
  return {
    quick,
    ways: inputs.length,
    picked: inputs.find((o) => o.id === e.selected) ?? null,
  };
}

export const pickedLabel = (e, picked) =>
  !picked
    ? ""
    : "→ " + (picked.music || picked.label) +
      (e.waiting ? " · at the last decision point" : picked.sync ? " · " + picked.sync : "");

// The kinds of mark that show where a change is heard, one tick each.
const LANDINGS = ["planned", "held", "applied", "pointed"];

// ── DOM helpers ────────────────────────────────────────────────────────

const setAttr = (node, name, value) => {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
};
const setPercent = (node, prop, f) => {
  const v = (f * 100).toFixed(2) + "%";
  if (node.style[prop] !== v) node.style[prop] = v;
};

// Puts `nodes` into `box` in order with the fewest moves: nodes already in
// place are never detached, so a focused or dragged control survives.
function place(box, nodes) {
  const keep = new Set(nodes);
  for (const child of [...box.children]) if (!keep.has(child)) child.remove();
  nodes.forEach((node, i) => {
    if (box.children[i] !== node)
      box.insertBefore(node, box.children[i] ?? null);
  });
}

// One node per item, rebuilt when its signature changes, patched otherwise.
function keyed(box) {
  const cache = new Map();
  return (items, keyOf, sigOf, build, patch) => {
    const seen = new Set();
    const nodes = items.map((item) => {
      const key = keyOf(item),
        sig = sigOf(item);
      seen.add(key);
      let hit = cache.get(key);
      if (!hit || hit.sig !== sig) {
        hit = build(item);
        hit.sig = sig;
        cache.set(key, hit);
      }
      patch(hit, item);
      return hit.node;
    });
    for (const key of cache.keys()) if (!seen.has(key)) cache.delete(key);
    place(box, nodes);
  };
}

const historyTime = (seconds) => {
  const tenths = Math.round(seconds * 10);
  return clock(tenths / 10) + "." + tenths % 10;
};

// What a history line says after its time.
export const lineText = (line) => {
  if (line.when == null) return line.text;
  // Where it lands comes before a closing remark: "… at 5:04.5 (cancelled)".
  const tail = line.remarks && line.text.endsWith(line.remarks) ? line.remarks : "";
  return line.text.slice(0, line.text.length - tail.length) + " at " + historyTime(line.when) + tail;
};

// The listener's own lines can be taken out of the log; a change still held
// back can be cancelled.
const REMOVABLE = { input: "Remove this change", pick: "Remove this pick", waiting: "Cancel this waiting change" };
export const removeLabel = (line) => REMOVABLE[line?.kind] ?? "";
// What the × of a line marked required says before its removal is tried.
const DEPENDS = "The music may depend on it; point here to check.";

export const droppedNote = (n) =>
  n === 1 ? "1 later pick no longer applies" : n + " later picks no longer apply";

// What the status line says once a line's event is removed.
export const removalStatus = (r) =>
  'Removed "' + r.label + '"' + (r.dropped ? "; " + droppedNote(r.dropped) : "");

// What makes a line the same line from one update to the next.
const lineKey = (line) =>
  JSON.stringify([line.kind, line.input, line.commands, line.gesture, line.entry, line.option, line.mark, line.text, line.at]);
// The same, but for what it says: a logic line counts its repeats.
const lineSpot = (line) =>
  JSON.stringify([line.kind, line.input, line.commands, line.gesture, line.entry, line.option, line.mark, line.at]);

// "Filter": the families of history lines, by the kinds each holds,
// and whether each is shown before the listener chooses. Which are shown is
// the view's alone: the session and its snapshot carry every line.
export const FAMILIES = [
  { id: "yours", label: "Yours", kinds: ["input", "pick", "waiting"], on: true, title: "Your changes and picks, and changes still held back" },
  { id: "game", label: "Game state", kinds: ["game", "kept"], on: true, title: "What the game set, and start settings kept" },
  { id: "system", label: "Music system", kinds: ["transition", "playback", "event", "stinger", "swap", "bridge"], on: true, title: "Transitions, playback, in-music events, stingers, layer swaps and bridges" },
  { id: "logic", label: "Logic timers", kinds: ["logic"], on: false, title: "What the game's silent logic lanes play and time" },
];
export const SHOWN_KEY = "sc-music.live-history";
const familyOf = new Map(FAMILIES.flatMap((f) => f.kinds.map((k) => [k, f.id])));
// The families shown, from what was saved ({ id: boolean }); the defaults
// where nothing usable was.
export const shownFamilies = (saved) =>
  Object.fromEntries(FAMILIES.map((f) => [f.id, typeof saved?.[f.id] === "boolean" ? saved[f.id] : f.on]));
// The lines the families shown let through; a line of no family is the game's.
export const shownLines = (history, shown) =>
  history.filter((line) => shown[familyOf.get(line.kind ?? "game") ?? "game"] !== false);

const ARM_DELAY = 150, // pointing at a × this long tries its removal
  ARMED = 4000; // a removal waiting for its second click goes after this long

// A ghost playhead for a seek bar's tick overlay: where the history line
// pointed at happened (with its time), and where its transition lands.
function ghostMarks() {
  const at = el("span", "", "live-ghost"),
    label = el("span", "", "live-ghost-time"),
    when = el("span", "", "live-tick landing pointed live-ghost-when");
  at.append(label);
  at.hidden = when.hidden = true;
  return { at, label, when };
}
// Puts the ghost at `at` (and the landing at `when`) seconds of a bar
// `duration` long; with `at` null it goes.
function placeGhost(g, at, when, duration) {
  g.at.hidden = at == null;
  g.when.hidden = at == null || when == null;
  if (at == null) return;
  setPercent(g.at, "left", fraction(at, duration));
  setText(g.label, historyTime(at));
  if (when != null) setPercent(g.when, "left", fraction(when, duration));
}


// ── The view ───────────────────────────────────────────────────────────

// Outside a browser window nothing is remembered unless a storage is given.
const defaultStorage = () => {
  if (typeof window === "undefined") return null;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

// `timers`: setTimeout and clearTimeout, for the tests; `storage`: where the
// families shown in history are remembered.
export function createLiveView(handlers, { setTimeout: later = globalThis.setTimeout, clearTimeout: cancel = globalThis.clearTimeout, storage = defaultStorage() } = {}) {
  let snap = null;
  const root = el("div", "", "live is-setup");

  // ── Top panel: the Library transport's look ──
  const top = el("div", "", "transport live-top");
  const head = el("div", "", "transport-head");
  const titleWrap = el("div", "", "track-title");
  const title = el("h2", "Music Logic");
  const kicker = el("span", "", "kicker");
  titleWrap.append(title, kicker);
  const actions = el("div", "", "transport-actions");
  const reset = button("Reset", () => handlers.onReset(), "ghost-btn");
  reset.title = "Clear the log back to the initial conditions";
  const download = button(
    "↓ Export mix",
    () => handlers.onDownload(),
    "ghost-btn",
  );
  download.title = "Export the whole log as one audio file";
  const file = el("input");
  file.type = "file";
  file.accept = ".json,application/json";
  file.hidden = true;
  file.onchange = () => {
    const selected = file.files[0];
    file.value = "";
    if (selected) handlers.onLoadLog(selected);
  };
  const save = button("Save Log", () => handlers.onSaveLog(), "ghost-btn");
  const load = button("Load Log", () => file.click(), "ghost-btn");
  const undo = button("↶ Undo", () => handlers.onUndo?.(), "ghost-btn");
  undo.title = "Take back the last pick, input change, reset or loaded log (Ctrl+Z)";
  const redo = button("↷ Redo", () => handlers.onRedo?.(), "ghost-btn");
  redo.title = "Bring back what was undone (Ctrl+Y)";
  actions.append(undo, redo, reset, save, load, download, file);
  head.append(titleWrap, actions);
  const deck = el("div", "", "transport-deck");
  const play = button("▶ Play", () => {
    const action = playAction(snap?.phase ?? "setup");
    handlers[action.handler]();
  });
  play.className = "primary play-btn";
  const stop = button("■", () => handlers.onStop(), "icon-btn");
  stop.title = "Stop";
  stop.setAttribute("aria-label", "Stop");
  const topTrack = el("div", "", "live-seek-wrap");
  const topSeek = seekBar("Seek", (s) => snap?.current && handlers.onSeekLog(s), topTrack);
  const topGhost = ghostMarks(),
    topTicks = el("div", "", "live-ticks");
  topTicks.append(topGhost.at, topGhost.when);
  topTrack.append(topSeek.input, topTicks);
  deck.append(play, stop, topTrack, topSeek.time);
  top.append(head, deck);

  // ── The log, under the families of history lines it shows ──
  const store = prefs(storage),
    shown = shownFamilies(store.getJSON(SHOWN_KEY, null));
  const logHead = el("div", "", "live-log-head");
  const filter = segmented("Filter", FAMILIES.map((f) => [f.id, f.label, f.title]), (ids) => {
    for (const f of FAMILIES) shown[f.id] = ids.includes(f.id);
    store.setJSON(SHOWN_KEY, shown);
    if (snap) update(snap);
  }, { multiple: true });
  filter.classList.add("live-filter");
  filter.set(FAMILIES.filter((f) => shown[f.id]).map((f) => f.id));
  const preview = el("div", "", "live-preview");
  preview.title = "Predicted next track";
  logHead.append(preview, filter);
  const log = el("ol", "", "live-log");
  log.setAttribute("aria-label", "Log");
  const renderLog = keyed(log);
  const announce = el("div", "", "live-announce");
  announce.setAttribute("aria-live", "polite");
  let announced = "";

  // ── Initial conditions ──
  const setup = el("section", "", "live-setup");
  setup.setAttribute("aria-label", "Game Inputs");
  const setupHead = el("div", "", "live-setup-head");
  const timingWrap = el("div", "", "live-inline");
  const timing = segmented("Changes apply", TIMINGS, (when) =>
    handlers.onInputTiming?.(when),
  );
  timingWrap.append(el("span", "Changes apply", "live-label"), timing);
  const startWrap = el("label", "Start", "live-inline live-label");
  const start = el("select");
  start.setAttribute("aria-label", "Start event");
  start.onchange = () => handlers.onStartEvent(start.value);
  startWrap.append(start);
  const idleToggle = el("button", "", "tiny-btn");
  idleToggle.type = "button";
  idleToggle.onclick = () => {
    root.classList.toggle("show-idle");
    patchIdleToggle();
  };
  const begin = button("Begin", () => handlers.onBegin(), "primary live-begin");
  // As in the Library: the game's values silence the piece, or some layers.
  const warning = el("span", "", "live-setup-note");
  warning.setAttribute("role", "status");
  setupHead.append(
    el("h2", "Game Inputs"),
    warning,
    timingWrap,
    startWrap,
    idleToggle,
    begin,
  );
  const grid = el("div", "", "live-conditions");
  const renderGrid = keyed(grid);
  setup.append(setupHead, grid);

  // ── Where next: every way on from a piece, in a window of its own ──
  // The inputs the option pointed at would set, shown on the Game Inputs.
  let pointed = new Map();
  const ways = createOptionsWindow({
    onChoose: (index, id, when) => handlers.onChoose(index, id, when),
    onAudition: (index, id, when) => handlers.onAudition?.(index, id, when),
    onConsider: (p) => handlers.onConsider?.(p),
    // Closed or moved by its own controls: the rows' buttons say so.
    onToggle: () => snap && update(snap),
    onPoint: (p) => {
      pointed = new Map((p?.needs ?? []).map((n) => [n.group, n.valueName]));
      if (handlers.onPoint) handlers.onPoint(p && { index: p.index, id: p.id, when: p.when });
      else if (snap) update(snap);
    },
  });

  root.append(top, setup, logHead, log, announce, ways.element);

  function patchIdleToggle() {
    const idle = (snap?.conditions ?? []).filter((c) => c.relevant === false);
    idleToggle.hidden = !idle.length;
    const open = root.classList.contains("show-idle");
    setText(
      idleToggle,
      open ? "Hide unused" : "Show unused (" + idle.length + ")",
    );
    idleToggle.title = "Conditions the music does not use right now";
    setAttr(idleToggle, "aria-expanded", String(open));
  }

  function buildCondition(c) {
    const node = el("label", "", "live-cond");
    node.title = c.name;
    const input = el("select");
    input.setAttribute("aria-label", c.name);
    input.add(new Option("—", ""));
    for (const o of c.options) {
      const option = new Option(o.name, o.id);
      option.title = o.name;
      input.add(option);
    }
    input.onchange = () => handlers.onCondition(c.id, input.value);
    node.append(el("span", c.name, "live-cond-name"), input);
    return { node, input };
  }
  function patchCondition(r, c) {
    const { node, input } = r;
    toggle(node, "idle", c.relevant === false);
    toggle(node, "unset", !c.value);
    // Changed, but held back until the point "Changes apply" names.
    toggle(node, "waiting", !!c.waiting);
    const title = c.waiting ? c.name + " · chosen; it changes at the point “Changes apply” names" : c.name;
    if (node.title !== title) node.title = title;
    // The option pointed at in "Where next" would set this input.
    const would = pointed.get(c.id) ?? "";
    toggle(node, "would-set", !!would);
    const name = node.firstElementChild;
    if (name && (name.dataset.would ?? "") !== would) name.dataset.would = would;
    // The game can set a value this container never tests; show it, not "—".
    const extra = c.value && !c.options.some((o) => o.id === c.value) ? c.value : "";
    const swapped = (r.extra?.value ?? "") !== extra;
    if (swapped) {
      r.extra?.remove();
      r.extra = extra ? new Option(c.valueName, extra) : null;
      if (r.extra) input.add(r.extra);
    }
    // A focused select is left alone, unless the option it showed just went.
    if (input.value !== (c.value ?? "") && (swapped || document.activeElement !== input))
      input.value = c.value ?? "";
  }
  function buildParameter(p) {
    const node = el("label", "", "live-cond live-param");
    node.title = p.name + " · double-click for the default";
    const name = el("span", "", "live-cond-name");
    const slider = parameterSlider(p, (value, gesture) => handlers.onParameter(p.id, value, gesture));
    name.append(el("span", p.name), slider.value);
    node.append(name, slider.input);
    return { node, slider };
  }
  function patchParameter(r, p) {
    toggle(r.node, "waiting", !!p.waiting);
    const would = pointed.get(p.id) ?? "";
    toggle(r.node, "would-set", !!would);
    r.node.firstElementChild.dataset.would = would;
    r.slider.update(p, p.actual);
  }

  // ── Log entries ──
  function buildEntry({ entry: e }) {
    const node = el("li", "", "live-entry");
    const r = { node, index: -1 };
    const head = el("div", "", "live-entry-head");
    r.num = el("span", "", "live-entry-num");
    r.name = el("h3", "");
    r.path = el("span", "", "live-path");
    r.tags = el("span", "", "live-tags");
    r.fading = el("span", "Fading out", "live-tag");
    r.layers = el("span", "", "live-layers");
    r.library = button("Open in Library", () => handlers.onOpenInLibrary?.(r.index), "tiny-btn");
    r.library.title = "Open this piece in the Library, with the game state it had here";
    r.tags.append(r.fading, r.layers, r.library);
    head.append(r.num, r.name, r.path, r.tags);
    const seekRow = el("div", "", "live-entry-seek");
    const track = el("div", "", "live-seek-wrap");
    r.seek = seekBar("Seek in " + e.name, (s) => handlers.onSeek(r.index, s), track);
    // Where the piece can be left: its entry and exit cues, the decision
    // points between them, and where a change is (or would be) heard.
    r.entryTick = el("span", "", "live-tick entry");
    r.exitTick = el("span", "", "live-tick exit");
    r.anywhere = el("span", "", "live-anywhere");
    r.points = el("span", "", "live-points");
    r.pointsSig = null;
    r.landings = LANDINGS.map((kind) => el("span", "", "live-tick landing " + kind));
    r.ghost = ghostMarks();
    const ticks = el("div", "", "live-ticks");
    ticks.append(r.anywhere, r.points, r.entryTick, r.exitTick, ...r.landings, r.ghost.at, r.ghost.when);
    track.append(r.seek.input, ticks);
    track.title = "Blue: entry cue · Yellow: exit cue · Small yellow: decision points, where a change of game input can be heard · Bright: where a change is heard · Thin blue: where it was made · Dashed: the history line pointed at";
    seekRow.append(track, r.seek.time);
    r.options = el("div", "", "live-options");
    r.options.setAttribute("role", "group");
    r.options.setAttribute("aria-label", "Next");
    r.optionsSig = null;
    r.buttons = [];
    r.quick = el("span", "", "live-quick");
    r.more = button("", () => {
      const mine = snap?.entries[r.index];
      if (!mine) return;
      const following = mine.state === "current";
      if (ways.open && (following ? ways.pinned == null : ways.pinned === mine.id)) ways.hide();
      else ways.show(following ? null : mine.id);
      // Paused, nothing else redraws this button's state.
      update(snap);
    }, "live-option live-more");
    r.more.type = "button";
    r.more.title = "Every place the music can go from this piece (W)";
    r.picked = el("span", "", "live-picked");
    r.options.append(r.quick, r.more, r.picked);
    r.history = el("ul", "", "live-history");
    r.history.setAttribute("aria-label", "Input changes, decisions and playback commands");
    node.append(head, seekRow, r.options, r.history);
    return r;
  }
  // Continue and Finish stay on the row; every change of game input is in
  // the "Where next" window.
  function buildOptions(r, options) {
    r.buttons = options.map((o) => {
      const b = el("button", "", "live-option");
      b.type = "button";
      if (o.key) {
        const key = el("span", String(o.key), "live-option-key");
        key.setAttribute("aria-hidden", "true");
        b.append(key);
      }
      b.append(el("span", o.label, "live-option-label"));
      b.title = o.label + (o.detail ? " — " + o.detail : "");
      b.onclick = () => handlers.onChoose(r.index, o.id, "soon");
      return { b, id: o.id };
    });
    place(
      r.quick,
      r.buttons.map((x) => x.b),
    );
  }
  function patchTicks(r, e) {
    const at = (seconds) => fraction(seconds, e.duration);
    const points = e.points?.at ?? [],
      sig = e.duration + "|" + points.join(",");
    if (sig !== r.pointsSig) {
      r.pointsSig = sig;
      r.points.replaceChildren(
        ...points.map((t) => {
          const tick = el("span", "", "live-tick point");
          tick.style.left = (at(t) * 100).toFixed(2) + "%";
          return tick;
        }),
      );
    }
    r.anywhere.hidden = !(e.points?.anywhere && e.duration);
    setPercent(r.anywhere, "left", at(e.entry));
    setPercent(r.anywhere, "width", Math.max(0, at(e.exit || e.duration) - at(e.entry)));
    LANDINGS.forEach((kind, i) => {
      const hit = (e.landings ?? []).find((l) => l.kind === kind);
      r.landings[i].hidden = !hit;
      if (hit) setPercent(r.landings[i], "left", at(hit.at));
    });
  }
  function patchEntry(r, { entry: e, index }) {
    r.index = index;
    toggle(r.node, "current", e.state === "current");
    toggle(r.node, "ahead", e.state === "ahead");
    setText(r.num, String(index + 1));
    setText(r.name, e.name);
    r.name.title = e.name;
    const path = (e.path ?? []).join(" › ");
    setText(r.path, path);
    r.path.title = path;
    r.library.hidden = !e.inLibrary;
    r.fading.hidden = !e.fading;
    setText(r.layers, layersLabel(e.layers));
    r.seek.update(e.position, e.duration);
    r.entryTick.hidden = !(e.duration && e.entry > 0);
    r.exitTick.hidden = !(e.duration && e.exit > 0 && e.exit < e.duration);
    setPercent(r.entryTick, "left", fraction(e.entry, e.duration));
    setPercent(r.exitTick, "left", fraction(e.exit, e.duration));
    const history = shownLines(e.history ?? [], shown);
    r.history.hidden = !history.length;
    for (let i = 0; i < history.length; i++) {
      const row = r.history.children[i] ?? r.history.appendChild(historyRow(r));
      patchLine(row, history[i]);
    }
    while (r.history.children.length > history.length) r.history.lastChild.remove();
    patchTicks(r, e);
    const { quick, ways: count, picked } = rowOptions(e);
    const sig = optionsKey(quick);
    if (sig !== r.optionsSig) {
      r.optionsSig = sig;
      buildOptions(r, quick);
    }
    for (const o of r.buttons) {
      const on = e.selected === o.id;
      toggle(o.b, "selected", on);
      setAttr(o.b, "aria-pressed", String(on));
    }
    r.more.hidden = !count;
    setText(r.more, "Where next · " + count);
    const open = ways.open && (e.state === "current" ? ways.pinned == null : ways.pinned === e.id);
    setAttr(r.more, "aria-expanded", String(open));
    toggle(r.more, "selected", open);
    r.picked.hidden = !picked;
    setText(r.picked, pickedLabel(e, picked));
    r.picked.title = picked ? picked.label + (picked.detail ? " — " + picked.detail : "") : "";
    toggle(r.picked, "waiting", !!e.waiting);
  }

  // ── History lines: pointing at one shows when it happened on its entry's
  // bar and on the whole log's; clicking it (or Enter) seeks there. Seeking
  // never shortens the log. The leading slot holds a dot, or on the
  // listener's own lines a × that takes the event out of the log (Delete on
  // the line does the same). Pointing at the ×, or focusing it, tries the
  // removal first: one that changes the music shows a warning, and takes a
  // second click, with what changes said under the line. Before that, the ×
  // of a line the music probably depends on (`required`) warns already; once
  // tried, the trial alone decides. A change still held back is cancelled at
  // once. ──
  let hover = null; // { r, row }: the line pointed at or focused
  let armed = null; // { row, timer }: the line whose removal waits for a second click
  function historyRow(r) {
    const row = el("li", "", "live-line");
    const mark = el("span", "", "live-line-mark");
    mark.setAttribute("aria-hidden", "true");
    row.append(mark, el("span", "", "live-line-time"), el("span", "", "live-line-text"));
    row.setAttribute("tabindex", "0");
    row.x = el("button", "×", "live-line-x");
    row.x.type = "button";
    row.note = el("span", "", "live-line-note");
    row.note.setAttribute("role", "status");
    const seek = () => row.line.kind !== "waiting" && handlers.onSeek(r.index, row.line.at);
    // A click on the × is the ×'s alone.
    row.onclick = (ev) => ev?.target?.closest?.(".live-line-x") || seek();
    row.x.onclick = (ev) => {
      ev?.stopPropagation?.();
      press(row);
    };
    let pointing = null;
    row.x.addEventListener("mouseenter", () => {
      cancel(pointing);
      pointing = later(() => trialOf(row), ARM_DELAY);
    });
    row.x.addEventListener("mouseleave", () => cancel(pointing));
    row.x.addEventListener("focus", () => trialOf(row));
    row.addEventListener("keydown", (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return;
      if (ev.key === "Escape" && armed?.row === row) {
        ev.preventDefault();
        ev.stopPropagation();
        return disarm();
      }
      if (ev.key === "Delete" && removeLabel(row.line)) {
        ev.preventDefault();
        return press(row);
      }
      // Enter on the × is a click on it.
      if (ev.key !== "Enter" || ev.target !== row) return;
      ev.preventDefault();
      seek();
    });
    for (const type of ["mouseenter", "focus"]) row.addEventListener(type, () => point(r, row));
    for (const type of ["mouseleave", "blur"]) row.addEventListener(type, () => unpoint(row));
    row.addEventListener("mouseleave", () => armed?.row === row && disarm());
    // Focus moving between the line and its × keeps a removal waiting.
    const away = (ev) => armed?.row === row && !row.contains(ev?.relatedTarget) && disarm();
    row.addEventListener("blur", away);
    row.x.addEventListener("blur", away);
    return row;
  }
  function patchLine(row, line) {
    row.line = line;
    const cls = "live-line kind-" + (line.kind ?? "game");
    if (row.className !== cls) row.className = cls;
    const [mark, time, text] = row.children,
      said = lineText(line);
    setText(time, historyTime(line.at));
    setText(text, said);
    const waiting = line.kind === "waiting";
    setAttr(row, "aria-label", (waiting ? "Waiting to be heard at " : "Seek to ") + historyTime(line.at) + ": " + said);
    row.title = waiting ? "Held back until then" : "Seek here";
    // A row reused for another line, or a log that changed, starts afresh;
    // pointed at, its ghost goes with the line it showed.
    const key = lineKey(line);
    if (row.key !== key || (row.trial && row.trial.log !== snap?.logKey)) {
      if (armed?.row === row) disarm();
      row.key = key;
      row.trial = null;
    }
    // Music playing on can make the line required after it was tried (a
    // piece entered since read what it set): the newer hint then stands.
    if (row.trial && row.trial.required !== line.required && armed?.row !== row) row.trial = null;
    const spot = lineSpot(line);
    if (row.spot !== spot && hover?.row === row) unpoint(row);
    row.spot = spot;
    const removable = !!removeLabel(line);
    if (removable !== (row.x.parentNode === mark)) {
      if (removable) {
        mark.append(row.x);
        mark.removeAttribute("aria-hidden");
      } else {
        row.x.remove();
        mark.setAttribute("aria-hidden", "true");
      }
      toggle(mark, "has-x", removable);
    }
    if (removable) paintX(row);
  }
  function paintX(row) {
    const x = row.x,
      label = removeLabel(row.line),
      t = row.trial?.result,
      on = armed?.row === row;
    // Until it is tried, a line the music probably depends on warns too.
    const hint = !t && !!row.line.required;
    setText(x, on ? "Remove?" : "×");
    toggle(x, "warn", t ? !!t.substantial : hint);
    toggle(x, "armed", on);
    setAttr(x, "aria-label", on ? "Confirm: " + label : label);
    const said = t?.substantial ? ". " + t.note : hint ? ". " + DEPENDS : row.line.kind === "waiting" ? "" : " from the log";
    const title = label + said + (on ? " Click again to remove." : "");
    if (x.title !== title) x.title = title;
  }
  // The trial of removing a row's line, asked of the session each time the ×
  // is pointed at or pressed: the session keeps its answer while the log
  // stands, but music playing on at the end of the log makes it longer, and
  // what was no change a minute ago can be one now. Null for a line that
  // names nothing to remove.
  function trialOf(row) {
    const line = row.line;
    if (!line || line.kind === "waiting" || !removeLabel(line)) return null;
    row.trial = { key: row.key, log: snap?.logKey, required: line.required, result: handlers.onTrial?.(line) ?? null };
    paintX(row);
    return row.trial.result;
  }
  function press(row) {
    const line = row.line;
    if (line.kind === "waiting") return void handlers.onCancelHeld?.(line.input);
    if (armed?.row === row) {
      disarm();
      return void handlers.onRemove?.(line);
    }
    const t = trialOf(row);
    if (!t) return;
    if (!t.substantial) return void handlers.onRemove?.(line);
    disarm();
    armed = { row, timer: later(disarm, ARMED) };
    setText(row.note, t.note + (t.dropped ? " " + droppedNote(t.dropped) + "." : ""));
    row.append(row.note);
    paintX(row);
  }
  function disarm() {
    if (!armed) return;
    const { row, timer } = armed;
    armed = null;
    cancel(timer);
    row.note.remove();
    if (removeLabel(row.line)) paintX(row);
  }
  function point(r, row) {
    if (hover && hover.row !== row) placeGhost(hover.r.ghost, null);
    hover = { r, row };
    paintGhost();
  }
  function unpoint(row) {
    if (hover?.row !== row) return;
    placeGhost(hover.r.ghost, null);
    hover = null;
    paintGhost();
  }
  // The entry's bar has the line at its own time; the whole log's bar at
  // the entry's offset plus that.
  function paintGhost() {
    const e = hover?.row.parentNode && hover.r.node.parentNode ? snap?.entries[hover.r.index] : null,
      line = e ? hover.row.line : null,
      offset = e?.offset ?? 0;
    if (hover) placeGhost(hover.r.ghost, line?.at, line?.when, e?.duration);
    placeGhost(topGhost, line ? offset + line.at : null, line?.when == null ? null : offset + line.when, snap?.timeline?.duration);
  }

  // ── Keyboard: Space plays/pauses; 1–9 picks an option of the current entry ──
  document.addEventListener("keydown", (ev) => {
    if (document.querySelector("dialog[open]")) return;
    if (!root.isConnected || root.closest("[hidden]") || !root.offsetParent)
      return;
    // Escape gives up a removal waiting for its second click, and nothing else.
    if (armed && ev.key === "Escape") {
      ev.preventDefault();
      return disarm();
    }
    const action = liveKeyAction(ev, snap, ways);
    if (!action) return;
    ev.preventDefault();
    if (action.type === "history") return void handlers[action.handler]?.();
    if (action.type === "play") return void (action.handler && handlers[action.handler]());
    if (action.type === "ways") {
      if (action.show) ways.show();
      else ways.hide();
      return update(snap);
    }
    handlers.onChoose(action.index, action.id, action.when);
  });

  function update(s) {
    snap = s;
    for (const phase of ["setup", "playing", "paused", "stopped"])
      toggle(root, "is-" + phase, s.phase === phase);
    const m = liveTransportModel(s);
    toggle(play, "is-loading", m.playLoading);
    setText(play, m.playText);
    play.title = m.playTitle;
    play.disabled = m.playDisabled;
    stop.disabled = m.stopDisabled;
    reset.disabled = m.resetDisabled;
    undo.disabled = m.undoDisabled;
    redo.disabled = m.redoDisabled;
    save.disabled = m.saveDisabled;
    load.disabled = m.loadDisabled;
    download.disabled = m.downloadDisabled;
    setText(download, m.downloadText);
    const c = s.current;
    setText(title, m.title);
    title.title = m.titleTip;
    setText(kicker, m.kicker);
    topSeek.input.disabled = m.seekDisabled;
    // The top bar spans the whole log; each entry has its own bar below.
    const whole = s.timeline ?? { position: 0, duration: 0 };
    topSeek.update(whole.position, whole.duration);
    const say = c && s.phase !== "setup" ? c.index + "|" + c.name : "";
    if (say !== announced) {
      announced = say;
      if (c) announce.textContent = "Now playing: " + c.name;
    }

    const next = predictedNext(s);
    preview.hidden = !next;
    if (next) {
      setText(preview, next);
      setAttr(preview, "aria-label", "Predicted next track: " + next);
    }
    renderLog(newestFirst(s.entries), (x) => x.entry.id, () => "", buildEntry, patchEntry);
    // The line waiting for a second click went with its entry.
    if (armed && !log.contains(armed.row)) disarm();
    log.hidden = logHead.hidden = !s.entries.length;
    if (!s.entries.length) ways.hide();
    ways.update(s);

    setText(warning, s.warning ?? "");
    warning.hidden = !s.warning;
    timing.set(s.inputTiming ?? "now");
    timingWrap.hidden = s.phase === "setup";
    startWrap.hidden = s.startEvents.length < 2;
    const startKey = s.startEvents.map((e) => e.id + "=" + e.name).join("|");
    if (start.dataset.key !== startKey) {
      start.dataset.key = startKey;
      start.replaceChildren(
        ...s.startEvents.map((e) => new Option(e.name, e.id)),
      );
    }
    if (start.value !== s.startEvent && document.activeElement !== start)
      start.value = s.startEvent;
    begin.hidden = s.phase !== "setup";
    patchIdleToggle();
    renderGrid(
      [
        ...s.conditions.map((c) => ({ c })),
        ...s.parameters.map((p) => ({ p })),
      ],
      (x) => (x.c ? "c:" + x.c.id : "p:" + x.p.id),
      (x) =>
        x.c
          ? JSON.stringify([x.c.name, x.c.options.map((o) => [o.id, o.name])])
          : x.p.name,
      (x) => (x.c ? buildCondition(x.c) : buildParameter(x.p)),
      (r, x) => (x.c ? patchCondition(r, x.c) : patchParameter(r, x.p)),
    );
    paintGhost();
  }

  return { element: root, update };
}
