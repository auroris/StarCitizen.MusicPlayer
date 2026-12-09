import type { LiveSnapshot, LiveEntry, LiveParameter, LiveCondition, KeyedOption } from "../../../types/live.d.ts";
import type { HistoryRow } from "./history-lines.ts";
import type { liveViewHandlers } from "./setup.ts";

interface EntryButton { b: HTMLButtonElement; id: string; badge?: string; label?: string }
interface EntryRow {
  node: HTMLLIElement; index: number; num: HTMLElement; name: HTMLElement; path: HTMLElement; tags: HTMLElement;
  fading: HTMLElement; layers: HTMLElement; library: HTMLButtonElement; seek: ReturnType<typeof seekBar>;
  entryTick: HTMLElement; exitTick: HTMLElement; anywhere: HTMLElement; points: HTMLElement; pointsSig: string | null;
  landings: HTMLElement[]; ghost: ReturnType<typeof ghostMarks>; options: HTMLElement; optionsSig: string | null;
  buttons: EntryButton[]; quick: HTMLElement; more: HTMLButtonElement; picked: HTMLElement; history: HTMLUListElement;
}
type IndexedEntry = { entry: LiveEntry; index: number };
type GameInput = { c: LiveCondition; p?: undefined } | { p: LiveParameter; c?: undefined };

import { segmented } from "../primitives/choices.ts";
import { seekBar } from "../primitives/seek-bar.ts";
import { parameterSlider } from "../primitives/parameter-slider.ts";
import { el, button, typingTarget, setText, toggle } from "../primitives/ui.ts";
import { createOptionsWindow } from "./options.ts";
import { prefs } from "../../state/prefs.ts";
import {
  FAMILIES,
  LANDINGS,
  SHOWN_KEY,
  fraction,
  layersLabel,
  liveKeyAction,
  liveTransportModel,
  newestFirst,
  optionsKey,
  pickedLabel,
  playAction,
  predictedNext,
  rowOptions,
  shownFamilies,
  shownLines,
} from "./view-model.ts";
import { ghostMarks, keyed, place, setAttr, setPercent, watchUse } from "./dom.ts";
import { createHistoryLines } from "./history-lines.ts";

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

// The pure half of the view, and the history lines with their removal
// flow, live in modules of their own; every name importers know is still
// exported from here.
export {
  optionIndex,
  historyKey,
  fraction,
  playAction,
  liveTransportModel,
  liveKeyAction,
  layersLabel,
  newestFirst,
  predictedNext,
  optionsKey,
  currentIndex,
  rowOptions,
  pickedLabel,
  lineText,
  removeLabel,
  droppedNote,
  removalStatus,
  FAMILIES,
  SHOWN_KEY,
  shownFamilies,
  shownLines,
} from "./view-model.ts";
// True when a keypress belongs to a form control, not to the choice keys.
export { typingTarget };
export { timeLabel } from "../primitives/seek-bar.ts";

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
export function createLiveView(handlers: ReturnType<typeof liveViewHandlers>, { setTimeout: later = globalThis.setTimeout, clearTimeout: cancel = globalThis.clearTimeout, storage = defaultStorage() } = {}) {
  let snap: LiveSnapshot | null = null;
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
    const selected = file.files?.[0];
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
  // The entries' history lines: seeking, the ghost of the line pointed at,
  // and taking the listener's own lines out of the log.
  const lines = createHistoryLines({ handlers, getSnap: () => snap, topGhost, later, cancel });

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
  const renderLog = keyed<IndexedEntry, EntryRow>(log);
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
  start.onchange = () => handlers.onStartEvent(Number(start.value));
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
  // A control in use is never moved, rebuilt or taken away under the
  // listener, even when the music's needs change; the grid catches up once
  // they are done with it.
  const gridUse = watchUse(grid, () => snap && update(snap));
  const renderGrid = keyed<GameInput, ReturnType<typeof buildCondition> | ReturnType<typeof buildParameter>>(grid, () => gridUse.busy);
  setup.append(setupHead, grid);

  // ── Where next: every way on from a piece, in a window of its own ──
  // The inputs the option pointed at would set, shown on the Game Inputs.
  let pointed = new Map<number, string>();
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

  function buildCondition(c: LiveCondition) {
    const node = el("label", "", "live-cond");
    node.title = c.name;
    const input = el("select");
    input.setAttribute("aria-label", c.name);
    input.add(new Option("—", ""));
    for (const o of c.options) {
      const option = new Option(o.name, String(o.id));
      option.title = o.name;
      input.add(option);
    }
    input.onchange = () => handlers.onCondition(c.id, input.value === "" ? null : Number(input.value));
    node.append(el("span", c.name, "live-cond-name"), input);
    return { node, input, extra: null as HTMLOptionElement | null };
  }
  function patchCondition(r: ReturnType<typeof buildCondition>, c: LiveCondition) {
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
    const name = node.firstElementChild as HTMLElement;
    if (name && (name.dataset.would ?? "") !== would) name.dataset.would = would;
    // The game can set a value this container never tests; show it, not "—".
    const extra = c.value && !c.options.some((o) => o.id === c.value) ? String(c.value) : "";
    const swapped = (r.extra?.value ?? "") !== extra;
    if (swapped) {
      r.extra?.remove();
      r.extra = extra ? new Option(c.valueName, extra) : null;
      if (r.extra) input.add(r.extra);
    }
    // A focused select is left alone, unless the option it showed just went.
    if (input.value !== String(c.value ?? "") && (swapped || document.activeElement !== input))
      input.value = String(c.value ?? "");
  }
  function buildParameter(p: LiveParameter) {
    const node = el("label", "", "live-cond live-param");
    node.title = p.name + " · double-click for the default";
    const name = el("span", "", "live-cond-name");
    const slider = parameterSlider(p, (value, gesture) => handlers.onParameter(p.id, value, gesture));
    name.append(el("span", p.name), slider.value);
    node.append(name, slider.input);
    return { node, slider };
  }
  function patchParameter(r: ReturnType<typeof buildParameter>, p: LiveParameter) {
    toggle(r.node, "waiting", !!p.waiting);
    const would = pointed.get(p.id) ?? "";
    toggle(r.node, "would-set", !!would);
    (r.node.firstElementChild as HTMLElement).dataset.would = would;
    r.slider.update(p, p.actual);
  }

  // ── Log entries ──
  function buildEntry({ entry: e }: IndexedEntry) {
    const node = el("li", "", "live-entry");
    const r = { node, index: -1 } as EntryRow;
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
  // A button whose option is still there is kept and patched (its key badge
  // comes and goes as the row stops or starts being the current one), so a
  // focused or pointed-at button is not swapped out from under the listener.
  function buildOptions(r: EntryRow, options: KeyedOption[]) {
    const had = new Map<string, EntryButton>(r.buttons.map((x) => [x.id, x]));
    r.buttons = options.map((o) => {
      const x = had.get(o.id) ?? { b: el("button", "", "live-option"), id: o.id, badge: undefined, label: undefined };
      const { b } = x;
      b.type = "button";
      const badge = o.key ? String(o.key) : "";
      if (x.badge !== badge || x.label !== o.label) {
        x.badge = badge;
        x.label = o.label;
        const parts = [];
        if (badge) {
          const key = el("span", badge, "live-option-key");
          key.setAttribute("aria-hidden", "true");
          parts.push(key);
        }
        parts.push(el("span", o.label, "live-option-label"));
        b.replaceChildren(...parts);
      }
      b.title = o.label + (o.detail ? " — " + o.detail : "");
      b.onclick = () => handlers.onChoose(r.index, o.id, "soon");
      return x;
    });
    place(
      r.quick,
      r.buttons.map((x) => x.b),
    );
  }
  function patchTicks(r: EntryRow, e: LiveEntry) {
    const at = (seconds: number) => fraction(seconds, e.duration);
    const points = e.points?.at ?? [],
      sig = e.duration + "|" + points.join(",");
    if (sig !== r.pointsSig) {
      r.pointsSig = sig;
      r.points.replaceChildren(
        ...points.map((t: number) => {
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
  function patchEntry(r: EntryRow, { entry: e, index }: IndexedEntry) {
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
      const row = r.history.children[i] ?? r.history.appendChild(lines.historyRow(r));
      lines.patchLine(row as HistoryRow, history[i]);
    }
    while (r.history.children.length > history.length) {
      const last = r.history.lastChild as HistoryRow;
      lines.release(last);
      last.remove();
    }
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
  function onKeydown(ev: KeyboardEvent) {
    if (document.querySelector("dialog[open]")) return;
    if (!root.isConnected || root.closest("[hidden]") || !root.offsetParent)
      return;
    // Escape gives up a removal waiting for its second click, and nothing else.
    if (lines.armedRow && ev.key === "Escape") {
      ev.preventDefault();
      return lines.disarm();
    }
    const action = liveKeyAction(ev, snap, ways);
    if (!action) return;
    ev.preventDefault();
    if (action.type === "history" && action.handler) return void handlers[action.handler]?.();
    if (action.type === "play") return void (action.handler && handlers[action.handler]());
    if (action.type === "ways") {
      if (action.show) ways.show();
      else ways.hide();
      return update(snap);
    }
    handlers.onChoose(action.index, action.id, action.when);
  }
  document.addEventListener("keydown", onKeydown);

  function update(s: LiveSnapshot | null) {
    if (!s) return;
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
    if (lines.armedRow && !log.contains(lines.armedRow)) lines.disarm();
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
        ...s.startEvents.map((e) => new Option(e.name, String(e.id))),
      );
    }
    if (start.value !== String(s.startEvent) && document.activeElement !== start)
      start.value = String(s.startEvent);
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
      (r, x) => {
        if ("input" in r && x.c) patchCondition(r, x.c);
        if ("slider" in r && x.p) patchParameter(r, x.p);
      },
    );
    lines.paintGhost();
  }

  // For a view taken down: its keys leave the document and no timer of its
  // lines fires.
  function destroy() {
    document.removeEventListener("keydown", onKeydown);
    gridUse.dispose();
    lines.dispose();
  }

  return { element: root, update, destroy };
}
