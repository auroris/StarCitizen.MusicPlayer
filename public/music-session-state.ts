// The session's transport and playback state, which several modules of the
// layer change, with the rules that hold between its parts and the small
// functions that change it. The log itself (timeline, record, marks, head)
// is music-session-run.ts's; what is held back, music-session-schedule.ts's.
//
// The transport's wait for the host (s.awaiting, s.transportGen):
//   null      nothing waits
//   "start"   a begin, play or resume waits for the host to activate or
//             resume: the view shows the Play button loading (starting())
//   "pause"   a pause waits for the host to suspend; a play then is not
//             refused, it supersedes the pause
// Every wait takes a new generation; any later transport action takes
// another (supersede() when it does not wait itself), and a wait that
// settles under a newer generation leaves the state to that action.
//
// Playback (music-session-playback.ts):
//   s.epoch      timeline time mapped onto the host's clock: one per stretch
//                of playback (playback.stretch)
//   s.stalled    the epoch waits for its first audio. Only while playing:
//                set by every stretch, cleared by the tick that finds the
//                audio ready.
//   s.moved      the playhead moved while not playing (a seek, a load, an
//                audition stepping in), so the next play takes up a new
//                stretch. Never while playing: every way into playing either
//                takes up a stretch, which clears it, or plays on unmoved.
//   s.finishing  a Finish latched while playing (see playback): playing or
//                paused only, a pause keeping it to play on; leaving the
//                playhead (playback.leave) and giving the Finish up clear it.
//   s.parked     a stopped session's playhead (park()), else null. Its two
//                times are not interchangeable:
//                  seconds  where Play starts the entry again, and where the
//                           autosave keeps it
//                  shown    where the playhead shows, when that is elsewhere:
//                           past the exit cue with the outro heard out (a
//                           Finish), or the end of what played
//                at() reads shownAt(); Play and the autosave read seconds.
//   s.trial      an audition (music-session-audition.ts), which pauses the
//                session and sets s.moved; trial.resume: the session plays on
//                when it ends (it was playing when the audition began, and no
//                pause came meanwhile).

// ── The transport's wait ───────────────────────────────────────────────
// Starts waiting for the host (`kind`: "start" or "pause"): the generation
// to settle with.
import type { MusicSession } from "./music-session.ts";
export function wait(s: MusicSession, kind: "start" | "pause") {
  s.awaiting = kind;
  return ++s.transportGen;
}
// The wait of generation `gen` is over: true when it is still the current
// transport action, which then waits no longer.
export function settled(s: MusicSession, gen: number) {
  if (gen !== s.transportGen) return false;
  s.awaiting = null;
  return true;
}
// A transport action that does not wait takes over from any that does.
export function supersede(s: MusicSession) {
  s.transportGen++;
  s.awaiting = null;
}
// What the view shows as starting: a start waiting for the host, or playing
// waiting for its first audio.
export const starting = (s: MusicSession) => s.awaiting === "start" || (s.phase === "playing" && !!s.stalled);

// ── Where a stopped session stands ─────────────────────────────────────
// Parks the playhead of a stopped session: Play starts entry `index` from
// `seconds`; it shows at `shown`, when given.
export function park(s: MusicSession, index: number, seconds = 0, shown?: number) {
  s.parked = shown == null ? { index, seconds } : { index, seconds, shown };
}
// Where a parked playhead shows.
export const shownAt = (p: NonNullable<MusicSession["parked"]>) => p.shown ?? p.seconds;
