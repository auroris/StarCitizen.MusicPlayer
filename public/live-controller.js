// Music Logic's wiring that is not DOM: the act() wrapper every view action
// goes through, the session autosave and its timers, the "Restored last
// session" notice and the switch between the Library and Music Logic.
import { createAutosave } from "./live-autosave.js";

// The Library entry a piece belongs to, if it has one (looked up once per id).
export function createCueLookup(getCues) {
  const cueOf = new Map();
  return (id) => {
    if (!cueOf.has(id)) cueOf.set(id, getCues().find((q) => q.choices?.includes(id)) ?? null);
    return cueOf.get(id);
  };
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
}) {
  // The session is kept across reloads: saved shortly after each thing the
  // listener does (once for a run of them, such as a slider drag), every few
  // seconds while it plays, and (by the caller) when the page is left.
  const keep = () => getSession() && autosave.save(getSession());
  let restored = false,
    soon;
  const keepSoon = () => {
    clearTimeout(soon);
    soon = setTimeout(keep, 400);
  };
  setInterval(() => getSession()?.phase === "playing" && keep(), 5000);

  // Wraps a view action: errors (thrown or rejected) go to the status line,
  // and the view is refreshed and the session saved soon after.
  const act =
    (fn) =>
    (...args) => {
      const after = () => (refresh(), keepSoon());
      try {
        const done = fn(...args);
        if (done?.then)
          done.then(after, (e) => (onStatus(e.message), after()));
      } catch (e) {
        onStatus(e.message);
      }
      after();
    };

  // Loads the saved session into a freshly mounted one; the next switch to
  // Music Logic says so.
  function restore(session) {
    restored = autosave.restore(session);
    return restored;
  }

  // `fresh`: the caller starts a new log at once, replacing any restored one.
  function setMode(on, { fresh = false } = {}) {
    if (on === isLive()) return;
    setLive(on);
    showMode(on);
    if (on) {
      stopLibrary();
      mount();
      onStatus(restored && !fresh ? "Restored last session" : "");
      restored = false;
    } else {
      getSession()?.pause().catch((e) => onStatus(e.message));
      getSession()?.forget();
      onStatus("");
    }
    refresh();
    updateMediaSession();
  }

  return { act, keep, restore, setMode };
}
