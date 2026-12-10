// Auditions: hearing where a way on leads without touching the log. The
// change is run on a preview of the simulation, and what would sound from a
// little before the music moves to a few seconds into the new piece is
// played through the host in place of the session, which steps aside and
// afterwards goes on (or stays paused) exactly where it was.
import type { MusicSession } from "./session.ts";
import type { EngineNote } from "../engine/engine.ts";
import { MARGIN, RATE } from "../engine/engine.ts";
import { rampOut } from "../engine/envelope.ts";
import { SOON, present } from "./voices.ts";
import { hostSync } from "./sync.ts";
import { latest, pickCommand } from "./schedule.ts";
import { clock, epochAt, stretch } from "./playback.ts";

const BEFORE = 2 * RATE, // of the piece being left
  AFTER = 8 * RATE, // of the piece arrived at
  FADE = RATE / 2,
  GAP = 4 * RATE, // the longest silence on the way that is played through
  SEARCH = 10 * 60 * RATE;

// What an audition of entry `index`'s option `id` plays, in timeline time:
// { from, at, end, voices, before, after }, or null when there is nothing to
// audition. `at` is when the change is made, `before`/`after` the game sync
// either side of it.
export function auditionPlan(s: MusicSession, index: number, id: string, when = "soon") {
  const e = s.entries[index],
    tl = s.timeline;
  if (!tl || !e?.choices.has(id)) return null;
  // From the playhead for the piece playing; for an earlier row, from where
  // a pick there would be made.
  const here = index === s.at().index,
    engine = here ? tl.engine : tl.stateAt(Math.max(s.entryTime(e, 0), e.enteredAt + 1)),
    now = engine.time,
    command = pickCommand(e, id),
    v = engine.voices().find((x) => x.id === e.voice);
  const held = here && when === "last" && v ? latest(tl, s.musicRoot, command, Math.min(v.exitAt, v.stopAt)) : null,
    at = held?.at ?? now,
    change = [{ ...command, at }];
  // Where it leads is the first piece with audio to come in after the
  // change: the game's silent rests on the way are not what is asked for.
  const entering = (n: EngineNote) =>
    n.kind === "pieceEntered" && n.root === s.musicRoot && n.voiceKind === "segment" && n.at > at && !s.catalog.silent(n.segment);
  const scout = engine.preview(change, { until: at + SEARCH, stop: entering }),
    landed = scout.notes.find(entering)?.at ?? at,
    planned = scout.notes.find((n): n is Extract<typeof n, { kind: "transitionPlanned" }> => n.kind === "transitionPlanned" && n.root === s.musicRoot && n.at === at),
    left = Math.min(planned?.boundary ?? landed, landed),
    // A long rest between leaving and arriving is skipped.
    from = Math.max(now, (landed - left > GAP ? landed : left) - BEFORE),
    end = landed + AFTER;
  const run = engine.preview(change, { until: end });
  return {
    from,
    at,
    end,
    voices: run.voices.filter((x) => !x.silent && x.committed && x.stopAt > from && x.start < end),
    before: engine.gameSync(),
    // As the change is made, so a slider's glide is heard moving.
    after: engine.preview(change, { until: at + 1 }).sync,
  };
}

export type Audition = NonNullable<ReturnType<typeof auditionPlan>> & {
  index: number; id: string; activating: boolean; resume: boolean; stalled: boolean; told: boolean; epoch: ReturnType<typeof epochAt>;
};

// The records the host gets, faded out where the audition ends.
function records(t: NonNullable<ReturnType<typeof auditionPlan>> & { epoch: ReturnType<typeof epochAt> }) {
  const end = t.end + t.epoch.offset;
  return present(t.voices, t.epoch).flatMap((r) => {
    if (r.start >= end) return [];
    if (r.stopAt <= end) return [r];
    const fade = Math.max(r.start, end - FADE);
    return [{ ...r, stopAt: end, points: rampOut(r.points, fade, end) }];
  });
}

// Starts an audition, or stops the one playing when asked for it again.
export async function startAudition(s: MusicSession, index: number, id: string, when?: string) {
  if (s.awaiting) return;
  const again = s.trial?.index === index && s.trial.id === id;
  endAudition(s, again);
  if (again) return;
  const plan = s.safely(() => auditionPlan(s, index, id, when));
  if (!plan) return;
  const playing = s.phase === "playing",
    gen = ++s.transportGen;
  // The session steps aside: whatever it had sounding stops, and it takes
  // up a new stretch of playback when it comes back.
  if (playing) s.phase = "paused";
  s.host.halt();
  Object.assign(s, { ringing: [], moved: true, told: null });
  const trial: Audition = {
    activating: true,
    ...plan,
    index,
    id,
    resume: playing,
    stalled: true,
    told: false,
    epoch: epochAt(s, plan.from, MARGIN),
  };
  s.trial = trial;
  try {
    await (s.active ? s.host.resume() : s.host.activate());
  } catch (error) {
    if (s.trial === trial) {
      trial.resume = false;
      endAudition(s);
    }
    throw error;
  }
  if (gen !== s.transportGen || s.trial !== trial) return;
  s.active = true;
  trial.activating = false;
  s.host.gameSync(hostSync(plan.before, s.trial.epoch.offset), { immediate: true });
  tickAudition(s);
}

// One step of the audition playing; false when there is none.
export function tickAudition(s: MusicSession, now = s.clock()) {
  const t = s.trial;
  if (!t) return false;
  if (t.activating) return true;
  const p = (s.p = clock(s, now));
  if (t.stalled) {
    // Nothing sounds until the first audio is loaded.
    t.epoch.offset = p + MARGIN - t.from;
    const rs = records(t),
      first = rs.filter((r) => r.start < p + SOON + MARGIN);
    s.host.want(rs);
    if (!first.every((r) => s.host.ready(r))) return true;
    t.stalled = false;
  }
  s.host.sync(records(t), p);
  if (!t.told && p >= t.at + t.epoch.offset) {
    t.told = true;
    s.host.gameSync(hostSync(t.after, t.epoch.offset));
  }
  if (p >= t.end + t.epoch.offset) endAudition(s);
  return true;
}

// Stops an audition and puts the session back as it was: playing on from
// where it stood, or paused.
export function endAudition(s: MusicSession, suspend = true) {
  const t = s.trial;
  if (!t) return;
  s.trial = null;
  s.host.halt();
  s.told = null;
  if (t.resume) {
    s.phase = "playing";
    stretch(s);
  } else if (suspend) Promise.resolve(s.host.suspend()).catch(() => {});
}
