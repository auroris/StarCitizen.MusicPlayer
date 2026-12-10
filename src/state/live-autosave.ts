import type { MusicSession } from "../music-logic/session/session.ts";
import type { LoggedCommand } from "../../types/music-session.d.ts";

// Keeps the Music Logic session across reloads: its log, where the playhead
// was and the changes held back (music-session-schedule.ts), per catalog, in
// the browser's local storage. Storage that is full or unavailable only means
// the session is not kept.
import { logData, refused } from "../music-logic/session/log.ts";
import { localSongs } from "../music-logic/pathbuilder/families.ts";
import { Schedule } from "../music-logic/session/schedule.ts";

const KEY = "sc-music.session:";

export function createAutosave(storage: Storage | undefined, catalog: string) {
  const key = KEY + catalog;
  const positionKey = "sc-music.position:" + catalog;
  // spared: a kept session that did not load for some other reason than
  // being refused; it stays, to be tried again, until a new one is saved.
  let metadata: string|undefined, lastCommand: LoggedCommand | undefined, lastPosition: string|undefined, spared = false;
  function clear() {
    storage?.removeItem(positionKey);
    storage?.removeItem(key);
    metadata = lastCommand = lastPosition = undefined;
  }
  return {
    save(session: MusicSession | undefined) {
      if (!storage) return;
      try {
        if (!session?.timeline) {
          if (!spared && (metadata !== undefined || storage.getItem(key) !== null)) clear();
          return;
        }
        spared = false;
        // A stopped session comes back where Play starts it again (its
        // parked seconds, not where it shows: music-session-state.ts); one a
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
        const signature = JSON.stringify({ ...log, head: undefined, required: undefined, changes, route: session.route });
        if (metadata !== signature || command !== lastCommand) {
          log.commands = session.timeline.commands;
          // Removing the old position first leaves a complete, restorable
          // baseline even if the following write fails.
          if (storage.getItem(positionKey) !== null) storage?.removeItem(positionKey);
          lastPosition = undefined;
          storage.setItem(key, JSON.stringify({ at, log, changes, route: session.route }));
          metadata = signature;
          lastCommand = command;
        } else if (position !== lastPosition) {
          storage.setItem(positionKey, position);
        }
        lastPosition = position;
      } catch {}
    },
    restore(session: MusicSession) {
      if (!storage) return false;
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
        const changes = Array.isArray(saved.changes) ? saved.changes.filter((c: unknown) => held(c, session)) : [];
        if (changes.length) session.schedule = new Schedule(changes);
        const r = saved.route;
        if (r && Number.isInteger(r.entry) && r.entry === session.at().index && session.entries[r.entry]
          && (r.held === null || (typeof r.held === "string" && (session.schedule.pickFor(r.entry) === r.held || session.entries[r.entry].taken === r.held)))
          && Array.isArray(r.hops) && r.hops.length
          && r.hops.every((h: { segment?: number; target?: number; kind?: string } | null) =>
            h && typeof h.target === "number" && session.nodes[h.target] && session.catalog.has(h.segment)
            && ["plays","event","written","other"].includes(h.kind ?? ""))) {
          const origin = r.origin ?? session.entries[r.entry].segmentId;
          const local = localSongs(session, origin);
          if (session.catalog.has(origin) && local(session.entries[r.entry].segmentId) && r.hops.every((h: { segment: number; kind: string }) => local(h.segment) && (h.kind === "event" || h.kind === "plays" || h.kind === "written")))
            session.route = { ...r, origin };
          else if (r.held && session.schedule.pickFor(r.entry) === r.held) session.schedule.release();
        }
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

// A change held back as the session saved it (music-session-schedule.ts),
// still to be made where the restored playhead is.
function held(c: unknown, s: MusicSession) {
  const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v),
    time = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= s.timeline!.time;
  if (!object(c) || !time(c.at) || !object(c.command)) return false;
  if (c.kind === "keep") return object(c.command.groups);
  if (!time(c.heard)) return false;
  if (c.kind === "pick") return typeof c.entry === "number" && !!s.entries[c.entry]?.options.some((o: { id: string }) => o.id === c.option);
  return c.kind === "input" && object(c.diff) && Array.isArray(c.ids) && c.ids.every((x: unknown) => Number.isSafeInteger(x) || typeof x === "string") && (c.carry === undefined || Number.isSafeInteger(c.carry));
}
