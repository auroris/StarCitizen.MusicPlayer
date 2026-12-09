import type { MusicSession } from "../src/music-logic/session/session.ts";
import type { ChoiceId, LibraryCue } from "../src/catalog/library.ts";
// Music Logic's wiring that is not DOM: the act() wrapper every view action
// goes through, the session autosave and its timers, the "Restored last
// session" notice and the switch between the Library and Music Logic.
import { createAutosave } from "../src/state/live-autosave.ts";

// The Library entry a piece belongs to, if it has one (looked up once per id).
export function createCueLookup(getCues: () => LibraryCue[]) {
  const cueOf = new Map<ChoiceId, LibraryCue | null>();
  return (id: ChoiceId) => {
    if (!cueOf.has(id)) cueOf.set(id, getCues().find((q) => q.choices?.includes(id)) ?? null);
    return cueOf.get(id);
  };
}

export interface ControllerOptions {
  storage?: Storage; catalog: string; autosave?: ReturnType<typeof createAutosave>;
  getSession(): MusicSession | undefined; refresh(): void; onStatus(text: string): void;
  isLive(): boolean; setLive(on: boolean): void; showMode(on: boolean): void;
  stopLibrary(): void; mount(): void; updateMediaSession(): void;
  setTimeout?(fn: () => void, ms: number): ReturnType<typeof globalThis.setTimeout>;
  clearTimeout?(id: ReturnType<typeof globalThis.setTimeout> | undefined): void;
  setInterval?(fn: () => void, ms: number): unknown;
}

// getSession() is the mounted session (or undefined); refresh() redraws the
// Music Logic view; isLive()/setLive() read and set the mode; showMode(on)
// shows it in the page; stopLibrary() stops Library playback; mount() builds
// Music Logic on first use; onStatus(text) is the status line.
export function createLiveController({
  storage,
  catalog,
  autosave = createAutosave(storage, catalog),
  getSession,
  refresh,
  onStatus,
  isLive,
  setLive,
  showMode,
  stopLibrary,
  mount,
  updateMediaSession,
  setTimeout = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout = (id) => globalThis.clearTimeout(id),
  setInterval = (fn, ms) => globalThis.setInterval(fn, ms),
}: ControllerOptions) {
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

  // `fresh`: the caller starts a new log at once, replacing any restored one.
  function setMode(on: boolean, { fresh = false } = {}) {
    if (on === isLive()) return;
    setLive(on);
    showMode(on);
    if (on) {
      stopLibrary();
      mount();
      onStatus(restored && !fresh ? "Restored last session" : "");
      restored = false;
    } else {
      getSession()?.pause().catch((e: unknown) => onStatus(e instanceof Error ? e.message : String(e)));
      getSession()?.forget();
      onStatus("");
    }
    refresh();
    updateMediaSession();
  }

  return { act, keep, restore, setMode };
}
