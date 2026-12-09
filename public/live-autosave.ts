// Keeps the Music Logic session across reloads: its log, where the playhead
// was and the changes held back (music-session-schedule.js), per catalog, in
// the browser's local storage. Storage that is full or unavailable only means
// the session is not kept.
import { logData, refused } from "./music-session-log.js";
import { Schedule } from "./music-session-schedule.js";

const KEY = "sc-music.session:";

export function createAutosave(storage, catalog) {
  const key = KEY + catalog;
  const positionKey = "sc-music.position:" + catalog;
  // spared: a kept session that did not load for some other reason than
  // being refused; it stays, to be tried again, until a new one is saved.
  let metadata, lastCommand, lastPosition, spared = false;
  function clear() {
    storage.removeItem(positionKey);
    storage.removeItem(key);
    metadata = lastCommand = lastPosition = undefined;
  }
  return {
    save(session) {
      try {
        if (!session?.timeline) {
          if (!spared && (metadata !== undefined || storage.getItem(key) !== null)) clear();
          return;
        }
        spared = false;
        // A stopped session comes back where Play starts it again (its
        // parked seconds, not where it shows: music-session-state.js); one a
        // Finish stopped, shown at its end, so that it comes back finished.
        const p = session.phase === "stopped" && !session.finished ? session.parked : null;
        const { index, seconds } = p ?? session.at();
        const at = { index, seconds };
        const position = JSON.stringify({ at, head: session.head });
        // Timeline commands are appended or truncated, never edited in place.
        const command = session.timeline.log.at(-1);
        const log = logData(session, null),
          changes = session.schedule.saved();
        // What the music depends on follows from the log: it changing is no change.
        const signature = JSON.stringify({ ...log, head: undefined, required: undefined, changes });
        if (metadata !== signature || command !== lastCommand) {
          log.commands = session.timeline.commands;
          // Removing the old position first leaves a complete, restorable
          // baseline even if the following write fails.
          if (storage.getItem(positionKey) !== null) storage.removeItem(positionKey);
          lastPosition = undefined;
          storage.setItem(key, JSON.stringify({ at, log, changes }));
          metadata = signature;
          lastCommand = command;
        } else if (position !== lastPosition) {
          storage.setItem(positionKey, position);
        }
        lastPosition = position;
      } catch {}
    },
    restore(session) {
      let saved, log, position;
      try {
        saved = JSON.parse(storage.getItem(key) ?? "null");
        if (!saved?.log) return false;
        log = typeof saved.log === "string" ? JSON.parse(saved.log) : saved.log;
        position = JSON.parse(storage.getItem(positionKey) ?? "null");
        if (position) log.head = position.head;
      } catch {
        try { clear(); } catch {}
        return false;
      }
      try {
        // This player's own session, played through once: replayed in full,
        // however long that takes.
        session.loadLog(JSON.stringify(log), { bounded: false });
        const at = position?.at ?? saved.at;
        session.seek(at?.index ?? 0, at?.seconds ?? 0);
        // After the seek, which lets go of a change held back. A save from
        // before changes were kept has none.
        const changes = Array.isArray(saved.changes) ? saved.changes.filter((c) => held(c, session)) : [];
        if (changes.length) session.schedule = new Schedule(changes);
        metadata = undefined;
        return true;
      } catch (e) {
        // Only a log that cannot be loaded here goes.
        if (!refused(e)) spared = true;
        else try { clear(); } catch {}
        return false;
      }
    },
  };
}

// A change held back as the session saved it (music-session-schedule.js),
// still to be made where the restored playhead is.
function held(c, s) {
  const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v),
    time = (v) => Number.isSafeInteger(v) && v >= s.timeline.time;
  if (!object(c) || !time(c.at) || !object(c.command)) return false;
  if (c.kind === "keep") return object(c.command.groups);
  if (!time(c.heard)) return false;
  if (c.kind === "pick") return !!s.entries[c.entry]?.options.some((o) => o.id === c.option);
  return c.kind === "input" && object(c.diff) && Array.isArray(c.ids) && c.ids.every((x) => typeof x === "string") && (c.carry === undefined || Number.isSafeInteger(c.carry));
}
