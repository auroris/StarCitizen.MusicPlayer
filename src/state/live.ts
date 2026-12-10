import type { MusicSession } from "../music-logic/session/session.ts";
import type { ChoiceId, LibraryCue } from "../catalog/library.ts";
import type { LiveNeed, LiveStructure, PointedOption } from "../../types/live.d.ts";
// The live store: whether Music Logic is shown (`shown`), the act() wrapper
// every view action goes through, the session autosave and its timers, the
// "Restored last session" notice, the session's structure as signals
// (`structure`, published by sync()), and what the view shows of the
// listener's own doing: the "Where next" window (open, the entry it is
// pinned to, when a pick takes effect), the option and the history line
// pointed at, and the families of history lines shown. `news` changes
// whenever the session did something, so an effect can publish it.
import { signal, type Signal } from "@preact/signals-core";
import { createAutosave } from "./live-autosave.ts";
import { createLiveStructure } from "./live-structure.ts";
import { structure as structureOf } from "../music-logic/session/view.ts";
import { pathbuilder } from "./pathbuilder.ts";
import { prefs } from "./prefs.ts";
import { FAMILIES, SHOWN_KEY, shownFamilies } from "./live-families.ts";

// Where "Where next" remembers its timing, "Keep open" and its position.
export const WHERE_NEXT_KEY = "sc-music.where-next";

// The Library entry a piece belongs to, if it has one (looked up once per id).
export function createCueLookup(getCues: () => LibraryCue[]) {
  const cueOf = new Map<ChoiceId, LibraryCue | null>();
  return (id: ChoiceId) => {
    if (!cueOf.has(id)) cueOf.set(id, getCues().find((q) => q.choices?.includes(id)) ?? null);
    return cueOf.get(id);
  };
}

export interface LiveOptions {
  storage?: Storage; catalog: string; autosave?: ReturnType<typeof createAutosave>;
  /** Whether Music Logic is shown: the shell store's, or a signal of its own. */
  shown?: Signal<boolean>;
  getSession(): MusicSession | undefined; onStatus(text: string): void;
  stopLibrary?(): void; resumeLibrary?(): void;
  setTimeout?(fn: () => void, ms: number): ReturnType<typeof globalThis.setTimeout>;
  clearTimeout?(id: ReturnType<typeof globalThis.setTimeout> | undefined): void;
  setInterval?(fn: () => void, ms: number): unknown;
  clearInterval?(id: unknown): void;
  /** The session's structure (session/view.ts structure()); injectable for tests. */
  describe?(session: MusicSession): LiveStructure;
}

// getSession() is the mounted session (or undefined); stopLibrary() and
// resumeLibrary() are the playback store's, for entering and leaving Music
// Logic; onStatus(text) is the status line.
export function createLive({
  storage,
  catalog,
  autosave = createAutosave(storage, catalog),
  getSession,
  onStatus,
  stopLibrary = () => {},
  resumeLibrary = () => {},
  setTimeout = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout = (id) => globalThis.clearTimeout(id),
  setInterval = (fn, ms) => globalThis.setInterval(fn, ms),
  clearInterval = (id) => globalThis.clearInterval(id as ReturnType<typeof globalThis.setInterval>),
  shown = signal(false),
  describe = structureOf,
}: LiveOptions) {
  const news = signal(0);
  const structure = createLiveStructure();
  const remembered = prefs(storage);
  const pb = pathbuilder(getSession, remembered);
  // Publishes the session's structure; only the parts that changed are written.
  const sync = () => {
    const session = getSession();
    if (session) structure.publish(describe(session));
    pb.sync();
  };
  const saved = (remembered.getJSON(WHERE_NEXT_KEY, {}) ?? {}) as Record<string, unknown>;
  // "Where next": open or not, the entry it was opened from (null: it
  // follows playback), and when a pick from it takes effect.
  const ways = signal<{ open: boolean; pinned: string | null }>({ open: false, pinned: null });
  const timing = signal<"soon" | "last">(saved.when === "last" ? "last" : "soon");
  // The option pointed at in "Where next" (Game Inputs show what it would
  // set) and the history line pointed at (a ghost on its entry's bar).
  const pointed = signal<(PointedOption & { needs: LiveNeed[] }) | null>(null);
  const pointedLine = signal<{ entry: string; key: string } | null>(null);
  // The families of history lines shown, remembered.
  const families = signal<Record<string, boolean>>(shownFamilies(remembered.getJSON(SHOWN_KEY, null) as Record<string, unknown> | null));
  const whereNext = {
    ways,
    timing,
    show(pinned: string | null = null) {
      ways.value = { open: true, pinned };
    },
    hide() {
      if (!ways.peek().open) return;
      ways.value = { open: false, pinned: null };
      pointed.value = null;
    },
    follow() {
      ways.value = { ...ways.peek(), pinned: null };
    },
    setTiming(when: "soon" | "last") {
      timing.value = when;
      remembered.setJSON(WHERE_NEXT_KEY, { ...((remembered.getJSON(WHERE_NEXT_KEY, {}) ?? {}) as object), when });
    },
    /** Merges `more` into what "Where next" remembers (Keep open, position). */
    remember(more: Record<string, unknown>) {
      remembered.setJSON(WHERE_NEXT_KEY, { ...((remembered.getJSON(WHERE_NEXT_KEY, {}) ?? {}) as object), ...more });
    },
    saved,
  };
  function showFamilies(ids: string[]) {
    families.value = Object.fromEntries(FAMILIES.map((f) => [f.id, ids.includes(f.id)]));
    remembered.setJSON(SHOWN_KEY, families.peek());
  }
  const refresh = () => {
    pb.sync();
    news.value++;
  };
  // The session is kept across reloads: saved shortly after each thing the
  // listener does (once for a run of them, such as a slider drag), every few
  // seconds while it plays, and (by the caller) when the page is left.
  const keep = () => {
    const session = getSession();
    if (session) autosave.save(session);
  };
  let restored = false,
    soon: ReturnType<typeof globalThis.setTimeout> | undefined;
  const keepSoon = () => {
    clearTimeout(soon);
    soon = setTimeout(keep, 400);
  };
  let periodic: unknown = setInterval(
    () => getSession()?.phase === "playing" && keep(),
    5000,
  );
  function dispose() {
    clearTimeout(soon);
    soon = undefined;
    if (periodic !== undefined) {
      clearInterval(periodic);
      periodic = undefined;
    }
  }

  // Wraps a view action: errors (thrown or rejected) go to the status line,
  // and the view is refreshed and the session saved soon after.
  const act =
    <Args extends unknown[]>(fn: (...args: Args) => unknown) =>
    (...args: Args) => {
      const after = () => (refresh(), keepSoon());
      try {
        const done = fn(...args);
        if (done && typeof done === "object" && "then" in done)
          Promise.resolve(done).then(after, (e: unknown) => (onStatus(e instanceof Error ? e.message : String(e)), after()));
      } catch (e) {
        onStatus(e instanceof Error ? e.message : String(e));
      }
      after();
    };

  // Loads the saved session into a freshly mounted one; the next switch to
  // Music Logic says so.
  function restore(session: MusicSession) {
    restored = autosave.restore(session);
    return restored;
  }

  // Shows Music Logic (on) or the Library. Effects show the mode and mount
  // Music Logic on first use. `fresh`: the caller starts a new log at once,
  // replacing any restored one.
  function setMode(on: boolean, { fresh = false } = {}) {
    if (on === shown.value) return;
    shown.value = on;
    if (on) {
      stopLibrary();
      onStatus(restored && !fresh ? "Restored last session" : "");
      restored = false;
    } else {
      getSession()?.pause().catch((e: unknown) => onStatus(e instanceof Error ? e.message : String(e)));
      getSession()?.forget();
      onStatus("");
      resumeLibrary();
    }
    refresh();
  }

  return {
    shown, news, isLive: () => shown.value, act, keep, restore, setMode, dispose,
    structure, sync, pathbuilder: pb, whereNext, pointed, pointedLine, families, showFamilies,
  };
}
