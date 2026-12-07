// Keeps the Music Logic session across reloads: its log and where the
// playhead was, per catalog, in the browser's local storage. Storage that is
// full or unavailable only means the session is not kept.
import { logData } from "./music-session-log.js";

const KEY = "sc-music.session:";

export function createAutosave(storage, catalog) {
  const key = KEY + catalog;
  let last = null;
  const write = (text) => {
    if (text === last) return;
    try {
      if (text) storage.setItem(key, text);
      else storage.removeItem(key);
      last = text;
    } catch {}
  };
  return {
    // Cheap to call often: nothing is written while nothing has changed.
    save(session) {
      if (!session?.timeline) return write("");
      const { index, seconds } = session.at();
      write(JSON.stringify({ at: { index, seconds }, log: logData(session) }));
    },
    // Loads what was kept, paused where it was left. False when there is
    // nothing, or it no longer fits this catalog (then it is dropped).
    restore(session) {
      let saved;
      try {
        saved = JSON.parse(storage.getItem(key) ?? "null");
      } catch {}
      if (!saved?.log) return false;
      try {
        session.loadLog(typeof saved.log === "string" ? saved.log : JSON.stringify(saved.log));
        session.seek(saved.at?.index ?? 0, saved.at?.seconds ?? 0);
        last = null;
        return true;
      } catch {
        write("");
        return false;
      }
    },
  };
}
