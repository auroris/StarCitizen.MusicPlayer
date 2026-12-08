// Keeps the Music Logic session across reloads: its log and where the
// playhead was, per catalog, in the browser's local storage. Storage that is
// full or unavailable only means the session is not kept.
import { logData } from "./music-session-log.js";

const KEY = "sc-music.session:";

export function createAutosave(storage, catalog) {
  const key = KEY + catalog;
  const positionKey = "sc-music.position:" + catalog;
  let metadata, lastCommand, lastPosition;
  function clear() {
    storage.removeItem(positionKey);
    storage.removeItem(key);
    metadata = lastCommand = lastPosition = undefined;
  }
  return {
    save(session) {
      try {
        if (!session?.timeline) {
          if (metadata !== undefined || storage.getItem(key) !== null) clear();
          return;
        }
        const { index, seconds } = session.at();
        const at = { index, seconds };
        const position = JSON.stringify({ at, head: session.head });
        // Timeline commands are appended or truncated, never edited in place.
        const command = session.timeline.log.at(-1);
        const log = logData(session, null);
        // What the music depends on follows from the log: it changing is no change.
        const signature = JSON.stringify({ ...log, head: undefined, required: undefined });
        if (metadata !== signature || command !== lastCommand) {
          log.commands = session.timeline.commands;
          // Removing the old position first leaves a complete, restorable
          // baseline even if the following write fails.
          if (storage.getItem(positionKey) !== null) storage.removeItem(positionKey);
          lastPosition = undefined;
          storage.setItem(key, JSON.stringify({ at, log }));
          metadata = signature;
          lastCommand = command;
        } else if (position !== lastPosition) {
          storage.setItem(positionKey, position);
        }
        lastPosition = position;
      } catch {}
    },
    restore(session) {
      try {
        const saved = JSON.parse(storage.getItem(key) ?? "null");
        if (!saved?.log) return false;
        const log = typeof saved.log === "string" ? JSON.parse(saved.log) : saved.log;
        const position = JSON.parse(storage.getItem(positionKey) ?? "null");
        if (position) log.head = position.head;
        session.loadLog(JSON.stringify(log));
        const at = position?.at ?? saved.at;
        session.seek(at?.index ?? 0, at?.seconds ?? 0);
        metadata = undefined;
        return true;
      } catch {
        try { clear(); } catch {}
        return false;
      }
    },
  };
}
