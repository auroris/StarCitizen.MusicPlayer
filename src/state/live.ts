import type { MusicSession } from "../music-logic/session/session.ts";
import type { ChoiceId, LibraryCue } from "../catalog/library.ts";
// The live store: whether Music Logic is shown (`shown`), the act() wrapper
// every view action goes through, the session autosave and its timers, and
// the "Restored last session" notice. `news` changes whenever the Music
// Logic view should be drawn again, so an effect can draw it.
import { signal, type Signal } from "@preact/signals-core";
import { createAutosave } from "./live-autosave.ts";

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
  shown = signal(false),
}: LiveOptions) {
  const news = signal(0);
  const refresh = () => news.value++;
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
  setInterval(() => getSession()?.phase === "playing" && keep(), 5000);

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

  return { shown, news, isLive: () => shown.value, act, keep, restore, setMode };
}
