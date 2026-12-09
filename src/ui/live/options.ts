import type { LiveSnapshot, LiveEntry, LiveOption, KeyedOption, PointedOption, LiveNeed } from "../../../types/live.d.ts";

interface WindowHandlers {
  onChoose(index: number, id: string, when: string): void;
  onAudition?(index: number, id: string, when: string): void;
  onPoint?(p: (PointedOption & { needs: LiveNeed[] }) | null): void;
  onConsider?(p: PointedOption | null): void;
  onToggle?(): void;
}

import { el, button, setText, toggle } from "../primitives/ui.ts";
import { segmented } from "../primitives/choices.ts";
import { prefs } from "../../state/prefs.ts";

// Music Logic's "Where next" window: every place the music can go from the
// piece it belongs to, as the decisions ahead allow, ranked the way the
// session ranks them. It floats over the log, follows the piece playing
// unless it was opened from another row, and stays open after a pick when
// "Keep open" is ticked.

const STORE = "sc-music.where-next";
const WHEN = [
  ["soon", "as soon as the music allows", "The change is made now; the music moves at the next decision point its transition waits for"],
  ["last", "at the last decision point", "The piece plays on; the change is made in time for its last decision point"],
];

// ── Pure helpers (unit-tested) ─────────────────────────────────────────

const text = (o: LiveOption) =>
  [o.label, o.music, o.status, ...(o.needs ?? []).flatMap((n) => [n.name, n.valueName])]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

// The options as the window lists them: what the music does on its own,
// the changes that fit where it is, and the rest of the game. `key` is the
// number key that picks the option (its place among all of them), or 0, and
// 0 for every option unless `keyed`: the keys act on the piece playing only.
export function optionSections(options: LiveOption[], query = "", keyed = true) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const out: {own: KeyedOption[]; here: KeyedOption[]; elsewhere: KeyedOption[]; total: number} = { own: [], here: [], elsewhere: [], total: 0 };
  options.forEach((o, i) => {
    const row = { ...o, key: keyed && i < 9 ? i + 1 : 0 };
    if (o.kind !== "input") return void out.own.push(row);
    out.total++;
    const t = text(o);
    if (!words.every((w) => t.includes(w))) return;
    (o.elsewhere ? out.elsewhere : out.here).push(row);
  });
  return out;
}

// What a row says under its name: the inputs it sets, most telling first.
export const needsLabel = (o: LiveOption) =>
  (o.needs ?? []).map((n) => n.name + ": " + n.valueName).join(" · ");

// Which entry the window shows: the row it was opened from while that row
// exists, else the piece playing, else the newest.
export function shownIndex(entries: LiveEntry[], pinned: string | null) {
  if (pinned != null && entries.some((e) => e.id === pinned))
    return entries.findIndex((e) => e.id === pinned);
  const current = entries.findIndex((e) => e.state === "current");
  return current >= 0 ? current : entries.length - 1;
}

export const windowKey = (entry: LiveEntry | undefined, query: string) =>
  JSON.stringify([
    entry?.id,
    entry?.state === "current",
    query,
    (entry?.options ?? []).map((o) => [o.id, o.label, o.music, o.status, o.sync, o.elsewhere, needsLabel(o)]),
  ]);

// Keeps a box of the given size on screen.
export function clampTo(x: number, y: number, width: number, height: number, viewWidth: number, viewHeight: number, margin = 8) {
  return {
    x: Math.max(margin, Math.min(x, viewWidth - width - margin)),
    y: Math.max(margin, Math.min(y, viewHeight - height - margin)),
  };
}

// ── The window ─────────────────────────────────────────────────────────

// Outside a browser window nothing is remembered unless a storage is given.
const defaultStorage = () => {
  if (typeof window === "undefined") return null;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

// handlers: onChoose(index, optionId), onPoint(option | null) as the pointer
// or focus moves over a row, so the view can show which inputs it would set;
// onConsider({ index, id, when } | null) as it reaches a row's audition
// button, and with null when the rows are rebuilt or the window closes;
// onToggle() when its own controls (×, Escape, Follow playback, a pick that
// closes it) close it or change the piece it shows, so the view can redraw.
// storage: where "Keep open", the timing and the position are remembered.
export function createOptionsWindow(handlers: WindowHandlers, { storage = defaultStorage() } = {}) {
  const store = prefs(storage);
  const saved = store.getJSON(STORE, {});
  let snap: LiveSnapshot | null = null,
    pinned: string | null = null,
    sig: string|null = null,
    shownId: string | undefined,
    rows: ReturnType<typeof buildRow>[] = [],
    query = "",
    place = saved.x != null ? { x: saved.x, y: saved.y } : null;
  const remember = () =>
    store.setJSON(STORE, { keep: keep.checked, when: selectedTiming, ...place });

  const root = el("section", "", "where-next");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Where next");
  root.hidden = true;

  const head = el("div", "", "where-next-head");
  const titles = el("div", "", "where-next-titles");
  const title = el("h2", "Where next");
  const from = el("span", "", "where-next-from");
  titles.append(title, from);
  const follow = button("Follow playback", () => {
    pinned = null;
    update(snap);
    handlers.onToggle?.();
  }, "tiny-btn");
  follow.title = "Show the options of the piece playing";
  const close = button("×", () => dismiss(), "icon-btn where-next-close");
  close.title = "Close (Esc)";
  close.setAttribute("aria-label", "Close");
  head.append(titles, follow, close);

  const filter = el("input", "", "where-next-filter");
  filter.type = "search";
  filter.placeholder = "Filter by music or game input";
  filter.setAttribute("aria-label", "Filter options");
  filter.oninput = () => {
    query = filter.value;
    update(snap);
  };

  const body = el("div", "", "where-next-body");
  const own = el("div", "", "where-next-own");
  const here = el("ol", "", "where-next-list");
  here.setAttribute("aria-label", "Fits where the music is");
  const elsewhereHead = el("h3", "Elsewhere in the game", "where-next-divider");
  elsewhereHead.title = "Changes that leave the current game mode, place or mission";
  const elsewhere = el("ol", "", "where-next-list");
  elsewhere.setAttribute("aria-label", "Elsewhere in the game");
  const empty = el("p", "", "where-next-empty");
  body.append(own, here, elsewhereHead, elsewhere, empty);

  const foot = el("div", "", "where-next-foot");
  const keepWrap = el("label", "", "where-next-keep");
  const keep = el("input");
  keep.type = "checkbox";
  keep.checked = !!saved.keep;
  keep.onchange = remember;
  keepWrap.append(keep, el("span", "Keep open"));
  keepWrap.title = "Stay open after a pick and show the new options as the music moves";
  const count = el("span", "", "where-next-count");
  // When a pick takes effect: at the first point its rule allows, or held
  // back so the piece plays up to its last one.
  const timing = el("fieldset", "", "where-next-timing");
  timing.append(el("legend", "Change"));
  let selectedTiming = saved.when === "last" ? "last" : "soon";
  const choices = segmented("Change", WHEN, (value: string) => {
    selectedTiming = value;
    remember();
  });
  choices.set(selectedTiming);
  timing.append(choices);
  foot.append(timing, keepWrap, count);

  root.append(head, filter, body, foot);

  // ── Moving it ──
  function settle() {
    if (root.hidden) return;
    const box = root.getBoundingClientRect();
    const at = place ?? { x: innerWidth - box.width - 20, y: innerHeight - box.height - 20 };
    const p = clampTo(at.x, at.y, box.width, box.height, innerWidth, innerHeight);
    root.style.left = p.x + "px";
    root.style.top = p.y + "px";
  }
  head.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 || (ev.target as Element).closest("button")) return;
    const box = root.getBoundingClientRect(),
      dx = ev.clientX - box.left,
      dy = ev.clientY - box.top;
    head.setPointerCapture(ev.pointerId);
    const move = (e: PointerEvent) => {
      place = { x: e.clientX - dx, y: e.clientY - dy };
      settle();
    };
    const done = () => {
      head.removeEventListener("pointermove", move);
      head.removeEventListener("pointercancel", done);
      head.removeEventListener("pointerup", done);
      remember();
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", done, { once: true });
    head.addEventListener("pointercancel", done, { once: true });
  });
  globalThis.addEventListener?.("resize", settle);
  root.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    ev.stopPropagation();
    if (filter.value && ev.target === filter) {
      filter.value = query = "";
      return update(snap);
    }
    dismiss();
  });

  // ── Rows ──
  let pointing = false;
  function point(option: LiveOption | null, index?: number) {
    if (!option && !pointing) return;
    pointing = !!option;
    handlers.onPoint?.(option ? { index: index!, id: option.id, when: selectedTiming, needs: option.needs ?? [] } : null);
  }
  function buildRow(o: KeyedOption, index: number, quick: boolean) {
    const b = el("button", "", quick ? "live-option" : "where-next-option");
    if (!quick && !o.elsewhere) {
      if (o.status === "Unheard music" || o.status === "Includes unheard music") b.classList.add("unheard");
      if (o.status === "Heard before") b.classList.add("heard");
    }
    b.type = "button";
    if (o.key) {
      const key = el("span", String(o.key), "live-option-key");
      key.setAttribute("aria-hidden", "true");
      b.append(key);
    }
    if (quick) b.append(el("span", o.label, "live-option-label"));
    else {
      const main = el("span", "", "where-next-main");
      const meta = el("span", "", "where-next-meta");
      if (o.status) meta.append(el("span", o.status, "where-next-status"));
      if (o.sync) meta.append(el("span", o.sync, "where-next-sync"));
      main.append(el("strong", o.music || o.label), el("span", needsLabel(o) || o.label, "where-next-needs"), meta);
      b.append(main);
    }
    if (quick) b.title = o.label + (o.detail ? " — " + o.detail : "");
    b.onclick = () => {
      point(null);
      // Continue and Finish act on the piece as it is; only a change waits.
      handlers.onChoose(index, o.id, quick ? "soon" : selectedTiming);
      pinned = null;
      if (!keep.checked) dismiss();
    };
    b.onpointerenter = b.onfocus = () => point(quick ? null : o, index);
    b.onpointerleave = b.onblur = () => point(null);
    if (quick) return { node: b, b, id: o.id };
    // Beside the pick: hear where it leads first. The log is not touched.
    const a = el("button", "▶", "where-next-audition");
    a.type = "button";
    a.setAttribute("aria-label", "Audition " + (o.music || o.label));
    a.onclick = () => handlers.onAudition?.(index, o.id, selectedTiming);
    // Pointing at it says it may be played next: its audio is got ready.
    a.onpointerenter = a.onfocus = () => handlers.onConsider?.({ index, id: o.id, when: selectedTiming });
    const li = el("li", "", "where-next-row");
    li.append(b, a);
    return { node: li, b, a, id: o.id };
  }

  function update(s: LiveSnapshot | null) {
    snap = s;
    if (root.hidden || !s) return;
    const index = shownIndex(s.entries, pinned),
      e = s.entries[index];
    if (pinned != null && e?.id !== pinned) pinned = null;
    follow.hidden = pinned == null || e?.state === "current";
    setText(from, e ? "from #" + (index + 1) + " · " + e.name : "");
    from.title = e?.name ?? "";
    const key = windowKey(e, query);
    if (key !== sig) {
      sig = key;
      // The row under the pointer is about to go, and takes its leave event with it.
      if (pointing) queueMicrotask(() => point(null));
      // New options: what was got ready for the old ones is let go.
      handlers.onConsider?.(null);
      const sections = optionSections(e?.options ?? [], query, e?.state === "current");
      const build = (list: KeyedOption[], quick: boolean) => list.map((o) => buildRow(o, index, quick));
      const quick = build(sections.own, true),
        fits = build(sections.here, false),
        far = build(sections.elsewhere, false);
      rows = [...quick, ...fits, ...far];
      // Another piece's options: they fade in, so the change is seen.
      if (e?.id !== shownId) for (const r of rows) r.node.classList.add("arrive");
      shownId = e?.id;
      own.replaceChildren(...quick.map((r) => r.node));
      here.replaceChildren(...fits.map((r) => r.node));
      elsewhere.replaceChildren(...far.map((r) => r.node));
      here.hidden = !fits.length;
      elsewhereHead.hidden = elsewhere.hidden = !far.length;
      filter.hidden = sections.total < 8 && !query;
      const shown = fits.length + far.length;
      empty.hidden = shown > 0;
      setText(
        empty,
        !e
          ? "The options appear with the first piece."
          : sections.total
            ? "Nothing matches the filter."
            : "No game input leads anywhere else from here.",
      );
      setText(count, sections.total ? (shown === sections.total ? shown : shown + " of " + sections.total) + " ways on" : "");
    }
    for (const r of rows) {
      const on = e?.selected === r.id;
      if (r.a) {
        const playing = s.audition?.index === index && s.audition.id === r.id;
        setText(r.a, playing ? "■" : "▶");
        toggle(r.a, "playing", playing);
        const title = playing ? "Stop the audition" : "Hear where this leads: a few seconds across the change. The log is not touched.";
        if (r.a.title !== title) r.a.title = title;
      }
      toggle(r.b, "selected", on);
      if (r.b.getAttribute("aria-pressed") !== String(on)) r.b.setAttribute("aria-pressed", String(on));
    }
  }

  function show(entryId: string | null = null) {
    pinned = entryId;
    const opening = root.hidden;
    root.hidden = false;
    sig = null;
    update(snap);
    settle();
    // Focus stays where it was, so the number keys go on picking.
    if (opening) body.scrollTop = 0;
  }
  function hide() {
    if (root.hidden) return;
    root.hidden = true;
    pinned = null;
    point(null);
    handlers.onConsider?.(null);
  }
  // Closed by its own controls: the view redraws what showed it open.
  function dismiss() {
    if (root.hidden) return;
    hide();
    handlers.onToggle?.();
  }

  return {
    element: root,
    update,
    show,
    hide,
    get open() {
      return !root.hidden;
    },
    // "soon" or "last": when a pick takes effect.
    get when() {
      return selectedTiming;
    },
    // The entry it was opened from, or null while it follows playback.
    get pinned() {
      return pinned;
    },
  };
}
