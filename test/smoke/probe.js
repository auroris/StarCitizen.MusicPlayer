// Installed in the player page once it has loaded: helpers for looking at
// the page, and timing of what the session does on the main thread.
//
// Two kinds of measurement, neither changing what the app does:
// - events: from a capture listener on window to a microtask queued by a
//   bubble listener, so the whole synchronous handler is counted, the
//   view's refresh (session.tick, snapshot, view.update) included;
// - spans: the session's own methods (and its log's and timeline's),
//   wrapped, nested, so a slow event can be traced to the code path that
//   took the time. The wrappers cost microseconds a call.
// The app's refresh while playing (tick, then snapshot, then view.update)
// is sampled on its own: update is the time from the end of snapshot() to
// the end of that task.
// Downloads are kept in the page (blob URLs and the anchor click that
// would save them), so nothing reaches the disk.
export function probe() {
  if (window.__smoke) return true;
  const s = window.scMusic?.session;
  if (!s) return false;
  const proto = Object.getPrototypeOf(s);
  const S = (window.__smoke = { armed: null, refresh: [], sampling: false, blobs: new Map(), downloads: [] });
  const now = () => performance.now();
  let depth = 0,
    inEvent = 0,
    sample = null;
  const where = () => {
    const e = s.entries[s.index];
    return { options: e?.options.length ?? 0, entries: s.entries.length };
  };

  // The session's own methods, on the instance; the log's (Record) and the
  // timeline's on their prototypes, as those objects are replaced as the
  // session goes (a branch derives a new timeline and record).
  const SESSION = [
    "begin", "open", "search", "startup", "arrival", "tick", "run", "snapshot", "landings", "nextTrackName",
    "choose", "pick", "choice", "arm", "latest", "lastPlan", "planOf", "branch", "derive", "setCondition", "setParameter", "edit",
    "change", "timing", "apply", "settle", "advanceTo", "reach", "position", "seek", "seekLog", "saveLog", "loadLog", "render",
    "point", "playPause", "pause", "stop", "reset", "feedHost", "prewarm", "lookahead", "parameterList",
    "holdPick", "fire", "keepEntry", "undo", "redo", "audition", "libraryPiece",
  ];
  const RECORD = ["feed", "label", "shortlist", "alternatives", "points"];
  const TIMELINE = ["command", "preview", "advance", "seek"];
  let later = true;
  const wrapLater = () => {
    if (!later || !s.timeline || !s.record) return;
    later = false;
    wrap(Object.getPrototypeOf(s.record), RECORD, "record.", true);
    wrap(Object.getPrototypeOf(s.timeline), TIMELINE, "timeline.", true);
  };
  function wrap(from, names, prefix = "", onProto = false) {
    for (const key of names) {
      const fn = from[key];
      if (typeof fn !== "function") continue;
      (onProto ? from : s)[key] = timed(fn, prefix + key);
    }
  }
  wrap(proto, SESSION);
  function timed(fn, name) {
    return function (...args) {
      const top = depth === 0,
        t0 = now();
      if (top && name === "tick" && !inEvent && S.sampling) sample = { t0 };
      depth++;
      let out;
      try {
        out = fn.apply(this, args);
      } finally {
        depth--;
        wrapLater();
        const ms = now() - t0,
          span = { name, ms, depth, event: !!inEvent };
        if (S.armed) {
          S.armed.spans.push(span);
          if (out?.then) out.then(() => (span.async = now() - t0), () => (span.async = now() - t0));
        }
        if (top && sample && !inEvent) {
          if (name === "tick") sample.tick = ms;
          if (name === "snapshot") {
            const done = now(),
              mine = sample;
            sample = null;
            mine.snapshot = ms;
            // view.update runs straight after snapshot(), in the same task.
            queueMicrotask(() => {
              mine.update = now() - done;
              S.refresh.push({ ...mine, ...where() });
            });
          }
        }
      }
      return out;
    };
  }

  // An event is timed from a capture listener on window to a microtask
  // queued by a bubble listener; one whose propagation a handler stops is
  // finished by a zero timeout instead.
  const starts = new Map();
  const finish = (ev, type) => {
    const t0 = starts.get(ev);
    if (t0 == null) return;
    starts.delete(ev);
    inEvent = starts.size;
    if (S.armed) S.armed.events.push({ type, ms: now() - t0 });
  };
  for (const type of ["click", "change", "input", "keydown", "dblclick"]) {
    window.addEventListener(type, (ev) => {
      starts.set(ev, now());
      inEvent = starts.size;
      setTimeout(() => finish(ev, type), 0);
    }, true);
    window.addEventListener(type, (ev) => queueMicrotask(() => finish(ev, type)));
  }

  // Downloads are kept in the page: nothing is written to disk.
  const createObjectURL = URL.createObjectURL;
  URL.createObjectURL = (blob) => {
    const url = createObjectURL.call(URL, blob);
    S.blobs.set(url, blob);
    return url;
  };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download && S.blobs.has(this.href)) return void S.downloads.push({ name: this.download, url: this.href });
    return click.call(this);
  };

  S.arm = (label) => (S.armed = { label, events: [], spans: [], ...where() });
  S.take = () => {
    const a = S.armed;
    S.armed = null;
    return a;
  };
  // Unwrapped reads, so looking does not count as work.
  S.snap = () => proto.snapshot.call(s);
  S.cur = () => S.snap().entries.find((e) => e.state === "current") ?? null;
  S.s = s;
  S.proto = proto;
  // The pick the session is holding back, if any: { at, heard }.
  S.heldPick = () => {
    const h = s.schedule?.held;
    return h?.kind === "pick" ? h : null;
  };

  // Whether the music has settled in a piece: no transition planned or
  // under way out of it, and at least `seconds` to its exit cue.
  S.settled = (seconds = 0) => {
    const lane = s.timeline?.engine.lanes().find((l) => l.root === s.musicRoot),
      v = lane?.cur ? s.timeline.engine.voices().find((x) => x.id === lane.cur) : null;
    return !!v && v.kind === "segment" && !lane.pending && v.stopAt >= v.exitAt && s.timeline.time >= v.entryAt && v.exitAt - s.timeline.time >= seconds * 48000;
  };

  // ── Looking at the page ──
  const live = () => document.querySelector("section[aria-label='Music Logic']");
  S.cond = name => live().querySelector(`[aria-label="Game state and parameters"] [aria-label="${CSS.escape(name)}"]`)?.closest("label") ?? null;
  S.entry = number => live().querySelector(`[data-entry="${number}"]`);
  S.transport = () => live().querySelector("[aria-label='Session transport']");
  S.playPause = () => [...S.transport().querySelectorAll("button")].find(button => /(?:Play|Pause)$/.test(button.textContent));
  S.exportDialog = () => [...document.querySelectorAll("dialog")].find(dialog => dialog.querySelector("h2")?.textContent === "Export...");
  // Picks a value in a Game Inputs select as the listener would: the
  // select's value changes, then a (bubbling) change event.
  // A value may come as the number the session keeps; options hold strings.
  S.select = (name, given) => {
    const value = String(given);
    const select = S.cond(name)?.querySelector("select");
    if (!select) throw Error("No Game Input " + name);
    if (![...select.options].some((o) => o.value === value)) throw Error(name + " has no option " + value);
    select.focus();
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    select.blur();
    return true;
  };
  S.optionsOf = (name) => [...(S.cond(name)?.querySelectorAll("select option") ?? [])].map((o) => ({ value: o.value, name: o.textContent }));
  S.button = (text, scope = document) => [...scope.querySelectorAll("button")].find((b) => b.textContent.trim() === text && b.offsetParent) ?? null;
  // The Show/Hide unused toggle, while it is shown.
  S.unused = () => [...live().querySelectorAll("[aria-label='Game Inputs'] button[aria-expanded]")].find((b) => /unused/.test(b.textContent) && !b.hidden && b.offsetParent) ?? null;
  S.row = () => live().querySelector("[data-entry][aria-current=true]");
  S.ways = () => document.querySelector("[role=dialog][aria-label='Where next']");
  // Where next rows, each with the option it stands for (the window lists
  // the options in order, those that fit first, then those elsewhere).
  S.rows = () => {
    const w = S.ways(),
      e = S.cur();
    if (!w || w.hidden || !e) return [];
    const [here, far] = [...w.querySelectorAll("ol[aria-label]")];
    const zip = (list, options) =>
      [...list.querySelectorAll("button[aria-pressed]:not([aria-label])")].map((b, i) => {
        const o = options[i];
        if (o) b.dataset.smokeRow = o.id;
        return { id: o?.id, text: b.textContent, music: b.querySelector("strong")?.textContent, option: o };
      });
    const inputs = e.options.filter((o) => o.kind === "input");
    return [...zip(here, inputs.filter((o) => !o.elsewhere)), ...zip(far, inputs.filter((o) => o.elsewhere))];
  };
  S.rowButton = (id) => S.ways().querySelector(`[data-smoke-row="${CSS.escape(id)}"]`);
  S.box = (el) => {
    const b = el.getBoundingClientRect();
    return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height };
  };
  S.ctx = () => window.scMusic.livePlayer?.ctx?.state ?? null;
  return true;
}
