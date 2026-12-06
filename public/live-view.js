import { el, button, clock } from "./ui.js";
import { createOptionsWindow } from "./live-options.js";

// Music Logic: an audio log. A transport on top, the log below it (newest
// track first, each with its own seek bar and the choice for what follows),
// and the initial conditions at the bottom. The app calls
// update(snapshot) many times a second; nodes are kept per entry and patched
// in place, and a new entry is inserted at the top without touching the rest.

const MODES = [
  ["auto", "Continue", "If I don't pick, the music goes on as the game would play it"],
  ["wait", "Hold", "If I don't pick, the track repeats until I do"],
];

// When a change made under Game Inputs takes effect.
const TIMINGS = [
  ["now", "At once", "The input changes now; the music moves when its transition allows"],
  ["beat", "Next beat", "The change is timed to be heard at the next beat of the piece playing"],
  ["bar", "Next bar", "The change is timed to be heard at the next bar of the piece playing"],
  ["last", "Last decision point", "The piece plays on; the change is made in time for its last decision point"],
];

// ── Pure helpers (unit-tested) ─────────────────────────────────────────

// Number key → option index, or -1.
export const optionIndex = (key, count) =>
  /^[1-9]$/.test(key) && Number(key) <= count ? Number(key) - 1 : -1;

// True when a keypress belongs to a form control, not to the choice keys.
export const typingTarget = (t) =>
  !!t && (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || !!t.isContentEditable);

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

export const layersLabel = (layers) =>
  layers?.total ? layers.audible + "/" + layers.total + " layers" : "";

export const timeLabel = (position, duration) =>
  clock(position) + " / " + clock(duration);

// Entries newest first, each with its index in the snapshot (oldest first).
export const newestFirst = (entries) =>
  entries.map((entry, index) => ({ entry, index })).reverse();

// Structural key of an entry's choice buttons.
export const optionsKey = (options) =>
  JSON.stringify(options.map((o) => [o.id, o.label, o.detail]));

// Index of the entry the number keys act on, or -1.
export const currentIndex = (entries) =>
  entries.findIndex((e) => e.state === "current");

// What an entry's row shows of its options: Continue and Finish as buttons
// (with their number keys), how many changes of game input the "Where next"
// window lists, and the one picked, if any.
export function rowOptions(e) {
  const quick = [],
    inputs = [];
  e.options.forEach((o, i) =>
    (o.kind === "input" ? inputs : quick).push({ ...o, key: i < 9 ? i + 1 : 0 }),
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

const setText = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};
const toggle = (node, cls, on) => {
  if (node.classList.contains(cls) !== on) node.classList.toggle(cls, on);
};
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

// A seek bar that never fights update(): it is left alone while dragged and
// commits on release, like the Library's.
function seekBar(label, commit, onDrag) {
  const input = el("input", "", "seek-slider");
  input.type = "range";
  input.min = 0;
  input.step = 0.01;
  input.setAttribute("aria-label", label);
  input.oninput = () => {
    input.dataset.drag = "yes";
    onDrag(Number(input.value));
  };
  input.onchange = () => {
    delete input.dataset.drag;
    commit(Number(input.value));
  };
  const release = () => delete input.dataset.drag;
  input.addEventListener("pointerdown", () => (input.dataset.drag = "yes"));
  input.addEventListener("pointerup", release);
  input.addEventListener("pointercancel", release);
  input.addEventListener("blur", release);
  input.set = (value, max) => {
    if (input.dataset.drag) return false;
    const m = String(Math.max(0, max || 0));
    if (input.max !== m) input.max = m;
    if (Math.abs(Number(input.value) - value) > 0.005) input.value = value;
    return true;
  };
  return input;
}

function segmented(label, options, pick) {
  const group = el("div", "", "seg-group");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", label);
  const buttons = options.map(([id, text, hint]) => {
    const b = button(text, () => pick(id), "seg-btn");
    b.type = "button";
    b.title = hint;
    group.append(b);
    return [id, b];
  });
  group.set = (value) => {
    for (const [id, b] of buttons)
      setAttr(b, "aria-pressed", String(id === value));
  };
  return group;
}

const historyTime = (seconds) => {
  const tenths = Math.round(seconds * 10);
  return clock(tenths / 10) + "." + tenths % 10;
};

const trim = (v) => String(Number(Number(v).toPrecision(4)));

// ── The view ───────────────────────────────────────────────────────────

export function createLiveView(handlers) {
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
    "↓ Download",
    () => handlers.onDownload(),
    "ghost-btn",
  );
  download.title = "Download the whole log as one file";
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
  const topTime = el("span", "0:00 / 0:00", "time");
  const topSeek = seekBar(
    "Seek",
    (s) => snap?.current && handlers.onSeekLog(s),
    (s) => setText(topTime, timeLabel(s, Number(topSeek.max))),
  );
  deck.append(play, stop, topSeek, topTime);
  top.append(head, deck);

  // ── The log ──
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
  const modeWrap = el("div", "", "live-inline");
  const mode = segmented("If I don't pick", MODES, (m) =>
    handlers.onDecisionMode(m),
  );
  modeWrap.append(el("span", "If I don't pick", "live-label"), mode);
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
    modeWrap,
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
    onPoint: (p) => {
      pointed = new Map((p?.needs ?? []).map((n) => [n.group, n.valueName]));
      if (handlers.onPoint) handlers.onPoint(p && { index: p.index, id: p.id, when: p.when });
      else if (snap) update(snap);
    },
  });

  root.append(top, setup, log, announce, ways.element);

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
    const value = el("output", "");
    name.append(el("span", p.name), value);
    const input = el("input");
    input.type = "range";
    input.min = p.min;
    input.max = p.max;
    input.step = "any";
    input.setAttribute("aria-label", p.name);
    let gesture;
    const release = () => {
      delete input.dataset.drag;
      gesture = undefined;
    };
    input.addEventListener("pointerdown", () => (input.dataset.drag = "yes"));
    input.addEventListener("pointerup", release);
    input.addEventListener("pointercancel", release);
    input.addEventListener("change", release);
    input.oninput = () => {
      value.textContent = trim(input.value);
      handlers.onParameter(p.id, Number(input.value), gesture ??= {});
    };
    const r = { node, input, value, p };
    input.ondblclick = () => {
      input.value = r.p.initial;
      value.textContent = trim(r.p.initial);
      handlers.onParameter(p.id, null);
    };
    node.append(name, input);
    return r;
  }
  // The range follows the segment playing, so it is patched here, not keyed:
  // a rebuild would drop the slider under the pointer mid-drag.
  function patchParameter(r, p) {
    const { input, value } = r;
    r.p = p;
    toggle(r.node, "waiting", !!p.waiting);
    if (input.dataset.drag) return;
    const min = String(p.min),
      max = String(p.max);
    if (input.min !== min) input.min = min;
    if (input.max !== max) input.max = max;
    if (Number(input.value) !== p.value) input.value = p.value;
    setText(value, trim(p.value));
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
    r.holding = el("span", "holding", "live-tag hold");
    r.holding.title = "Repeating until you pick";
    r.fading = el("span", "Fading out", "live-tag");
    r.layers = el("span", "", "live-layers");
    r.library = button("Open in Library", () => handlers.onOpenInLibrary?.(r.index), "tiny-btn");
    r.library.title = "Open this piece in the Library, with the game state it had here";
    r.tags.append(r.holding, r.fading, r.layers, r.library);
    head.append(r.num, r.name, r.path, r.tags);
    const seekRow = el("div", "", "live-entry-seek");
    const track = el("div", "", "live-seek-wrap");
    r.time = el("span", "", "time");
    r.seek = seekBar(
      "Seek in " + e.name,
      (s) => handlers.onSeek(r.index, s),
      (s) => setText(r.time, timeLabel(s, Number(r.seek.max))),
    );
    // Where the piece can be left: its entry and exit cues, the decision
    // points between them, and where a change is (or would be) heard.
    r.entryTick = el("span", "", "live-tick entry");
    r.exitTick = el("span", "", "live-tick exit");
    r.anywhere = el("span", "", "live-anywhere");
    r.points = el("span", "", "live-points");
    r.pointsSig = null;
    r.landings = LANDINGS.map((kind) => el("span", "", "live-tick landing " + kind));
    const ticks = el("div", "", "live-ticks");
    ticks.append(r.anywhere, r.points, r.entryTick, r.exitTick, ...r.landings);
    track.append(r.seek, ticks);
    track.title = "Blue: entry cue · Yellow: exit cue · Small yellow: decision points, where a change of game input can be heard · Bright: where a change is heard · Thin blue: where it was made";
    seekRow.append(track, r.time);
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
    }, "live-option live-more");
    r.more.type = "button";
    r.more.title = "Every place the music can go from this piece (W)";
    r.picked = el("span", "", "live-picked");
    r.options.append(r.quick, r.more, r.picked);
    r.history = el("ul", "", "live-history");
    r.history.setAttribute("aria-label", "Input changes and decisions");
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
    r.holding.hidden = !e.holding;
    r.fading.hidden = !e.fading;
    setText(r.layers, layersLabel(e.layers));
    if (r.seek.set(e.position, e.duration))
      setText(r.time, timeLabel(e.position, e.duration));
    r.entryTick.hidden = !(e.duration && e.entry > 0);
    r.exitTick.hidden = !(e.duration && e.exit > 0 && e.exit < e.duration);
    setPercent(r.entryTick, "left", fraction(e.entry, e.duration));
    setPercent(r.exitTick, "left", fraction(e.exit, e.duration));
    const history = e.history ?? [];
    r.history.hidden = !history.length;
    for (let i = 0; i < history.length; i++) {
      const line = history[i];
      const row = r.history.children[i] ?? r.history.appendChild(el("li"));
      setText(row, historyTime(line.at) + "  " + line.text +
        (line.when == null ? "" : " at " + historyTime(line.when)));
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

  // ── Keyboard: Space plays/pauses; 1–9 picks an option of the current entry ──
  document.addEventListener("keydown", (ev) => {
    if (!snap || typingTarget(ev.target)) return;
    if (document.querySelector("dialog[open]")) return;
    if (!root.isConnected || root.closest("[hidden]") || !root.offsetParent)
      return;
    const history = historyKey(ev);
    if (history) {
      ev.preventDefault();
      return void handlers[history === "undo" ? "onUndo" : "onRedo"]?.();
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat) return;
    if (ev.code === "Space") {
      if (ev.target?.tagName === "BUTTON") return;
      ev.preventDefault();
      const action = playAction(snap.phase);
      handlers[action.handler]();
      return;
    }
    const index = currentIndex(snap.entries);
    const e = snap.entries[index];
    if (!e) return;
    if (ev.key === "w" || ev.key === "W") {
      ev.preventDefault();
      if (ways.open && ways.pinned == null) ways.hide();
      else ways.show();
      return update(snap);
    }
    const i = optionIndex(ev.key, e.options.length);
    if (i < 0) return;
    ev.preventDefault();
    const o = e.options[i];
    handlers.onChoose(index, o.id, o.kind === "input" ? ways.when : "soon");
  });

  function update(s) {
    snap = s;
    for (const phase of ["setup", "playing", "paused", "stopped"])
      toggle(root, "is-" + phase, s.phase === phase);
    const action = playAction(s.phase);
    setText(play, action.text);
    play.title = action.title;
    stop.disabled = s.phase === "setup" || s.phase === "stopped";
    reset.disabled = !s.entries.length;
    undo.disabled = !s.canUndo;
    redo.disabled = !s.canRedo;
    save.disabled = !s.entries.length;
    load.disabled = !!s.busy;
    download.disabled = !s.canDownload || !!s.busy;
    setText(download, s.busy ?? "↓ Download");
    const c = s.current;
    setText(title, c?.name ?? "Music Logic");
    title.title = c?.name ?? "";
    setText(kicker, c ? "#" + (c.index + 1) + " of " + s.entries.length : "");
    topSeek.disabled = !c;
    // The top bar spans the whole log; each entry has its own bar below.
    const whole = s.timeline ?? { position: 0, duration: 0 };
    if (topSeek.set(whole.position, whole.duration))
      setText(topTime, timeLabel(whole.position, whole.duration));
    const say = c && s.phase !== "setup" ? c.index + "|" + c.name : "";
    if (say !== announced) {
      announced = say;
      if (c) announce.textContent = "Now playing: " + c.name;
    }

    const rows = newestFirst(s.entries);
    if (c && s.nextTrackName)
      rows.splice(rows.findIndex(row => row.index === c.index), 0, { preview: s.nextTrackName });
    renderLog(
      rows,
      (x) => x.preview ? "preview" : x.entry.id,
      () => "",
      (x) => {
        if (!x.preview) return buildEntry(x);
        const node = el("li", "", "live-entry live-preview");
        node.title = "Predicted next track";
        return { node };
      },
      (row, x) => {
        if (x.preview) {
          setText(row.node, x.preview);
          setAttr(row.node, "aria-label", "Predicted next track: " + x.preview);
        } else patchEntry(row, x);
      },
    );
    log.hidden = !s.entries.length;
    if (!s.entries.length) ways.hide();
    ways.update(s);

    setText(warning, s.warning ?? "");
    warning.hidden = !s.warning;
    mode.set(s.decisionMode ?? "auto");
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
  }

  return { element: root, update };
}
