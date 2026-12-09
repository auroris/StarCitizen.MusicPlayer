// The listener's picks of a way on for an entry (Continue, Finish, or an
// option's inputs), made at once, held back for the piece's last decision
// point, or (after a Finish stopped the music) resuming it; and the changes
// the session itself makes as they fall due (music-session-schedule.ts).
// Every pick is a session mark for the view; an option is also a plain
// game-input change at the playhead. Functions of the session `s`.
import type { MusicSession } from "./music-session.ts";
import type { SessionEntry } from "../types/music-session.d.ts";
import type { ScheduleChange } from "./music-session-schedule.ts";
import { MARGIN } from "./music-engine.ts";
import { CONTINUE, FINISH } from "./music-session-record.ts";
import { latest, pickCommand } from "./music-session-schedule.ts";
import { feedHost, leave, restart, unfinish } from "./music-session-playback.ts";
import { playFrom } from "./music-session-transport.ts";
import { endAudition } from "./music-session-audition.ts";
import { park, settled, wait } from "./music-session-state.ts";

// when "last": the change is held back so the piece plays up to the last
// point from which it can still be heard before the piece ends.
export function pick(s: MusicSession, index: number, id: string, when = "soon", again = false): void | Promise<void> {
  endAudition(s);
  const e = s.entries[index];
  if (!e || !e.options.some((o) => o.id === id)) return;
  const current = s.phase === "setup" ? -1 : s.at().index;
  const resumes = s.phase === "stopped" && s.finished?.index === index && index === current;
  const hold = when === "last" && e.choices.has(id) && index === current && s.phase !== "stopped" && !s.finishing;
  if (!resumes && !hold && e.picked && e.pick === id && s.schedule.held?.kind !== "pick") return;
  // Held back where it cannot be, it is made at once: still the one step.
  if (!again) s.step("pick");
  if (hold) return holdPick(s, index, id) ? undefined : pick(s, index, id, "soon", true);
  s.schedule.release();
  if (resumes) return resume(s, e, id);
  if (s.finishing?.index === index && id !== FINISH) unfinish(s);
  // The entry must exist where the pick is logged.
  const T = Math.max(index === current ? s.timeline!.time : s.entryTime(e, 0), e.enteredAt + 1),
    move = T !== s.timeline!.time;
  if (move) leave(s);
  s.branch(T);
  choice(s, index, id);
  if (move) playFrom(s, index, 0);
  else s.settle();
}
// An option is a plain game-input change at the playhead; every pick is
// also a session mark for the view.
function choice(s: MusicSession, index: number, id: string, resumed = false) {
  const e = s.entries[index];
  if (e.choices.has(id)) {
    s.apply(pickCommand(e, id));
    s.applied = { index, at: s.timeline!.time };
  }
  s.mark({ entry: index, id, ...(resumed && { resume: true }) });
}
// After a finish: Continue goes on from the piece's exit cue, another
// option applies its inputs there, Finish plays the piece again.
async function resume(s: MusicSession, e: SessionEntry, id: string) {
  if (id === FINISH) {
    park(s, e.index);
    return s.playPause();
  }
  if (s.awaiting) return;
  const f = s.finished;
  if (!f) return;
  const same = (g: typeof s.finished) => g?.voice === f.voice && g.exitAt === f.exitAt;
  const gen = wait(s, "start");
  try {
    await (s.active ? s.host.resume() : s.host.activate());
    if (gen !== s.transportGen || !same(s.finished)) return;
    s.active = true;
  } finally {
    settled(s, gen);
  }
  if (s.timeline!.time < f.exitAt) s.position(f.exitAt);
  s.branch(s.timeline!.time);
  choice(s, e.index, id, true);
  s.phase = "playing";
  s.parked = null;
  s.note("choice", "Continuing after " + e.name);
  restart(s, MARGIN, { skip: new Set([f.voice]) });
}
// Holds a pick back for the last decision point of its piece. False when
// waiting would gain nothing: the change leads nowhere new, or even now it
// is too late for this piece.
function holdPick(s: MusicSession, index: number, id: string) {
  if (s.schedule.pickFor(index) === id) return true;
  s.schedule.release();
  s.branch(s.timeline!.time);
  const e = s.entries[index],
    v = s.timeline!.engine.voices().find((x) => x.id === e?.voice),
    command = pickCommand(e, id),
    found = v && latest(s.timeline!, s.musicRoot, command, Math.min(v.exitAt, v.stopAt));
  if (!found) return false;
  s.schedule.hold({ kind: "pick", ...found, entry: index, option: id, command });
  if (s.phase === "playing") feedHost(s);
  return true;
}
// The way on an entry stands to take: a pick held back for it, else
// Continue where a Game Input change held back takes the place of its
// Finish (the music goes on already), else the pick logged, else the
// default (s.defaultOf).
export function selectedOf(s: MusicSession, e: SessionEntry) {
  return s.schedule.pickFor(e.index) ?? (s.schedule.carries(e.index) ? CONTINUE : e.picked ? e.pick : s.defaultOf());
}

// ── Scheduled changes ──────────────────────────────────────────────────
// Makes a scheduled change `d`, at the end of the log: part of the undo step
// that scheduled it.
export function fire(s: MusicSession, d: ScheduleChange) {
  s.schedule.take(d);
  s.step("fire");
  s.branch(s.timeline!.time);
  if (d.kind === "pick") choice(s, d.entry, d.option);
  else if (d.kind === "input") s.change(d.command, d.carry ?? null);
  else s.apply(d.command);
}
