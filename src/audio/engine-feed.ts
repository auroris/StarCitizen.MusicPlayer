import type { Voice, LoopVoice, Feed } from "../../types/player.d.ts";
// How a Player voice's clips (src/audio/engine.ts) get their audio: each clip has
// a feed { stream, w (its window, clipWindow), when, cursor (frames of the
// window given out so far), into (the node it plays into), sources }, and
// each piece of its recording decoded in time becomes a buffer source on the
// context, one after another on exact frames.
import { clipRun } from "./engine-policy.ts";

export const FEED_AHEAD = 8, // seconds before it sounds that a piece gets its audio node
  JOIN = 0.02; // how soon after now a late piece joins in

// True for a context that renders its whole graph in one go.
export const offline = (ctx: BaseAudioContext) => "startRendering" in ctx;

// The context time at which `cursor` frames into feed `f`'s window sound on a
// context at `rate`. A clip starts on one of the context's own frames.
export function moment(f: Feed, cursor: number, rate: number) {
  const r = f.stream.rate;
  f.frame ??= rate > 0 ? Math.round(f.when * rate) : null;
  if (rate > 0 && rate === r) return (f.frame! + cursor) / rate;
  return (f.frame == null ? f.when : f.frame / rate) + cursor / r;
}

// Stops audio nodes, at `when` or at once; one already stopped is no matter.
export function stopSources(sources: Iterable<AudioScheduledSourceNode>, when?: number) {
  for (const s of sources) {
    try {
      when === undefined ? s.stop() : s.stop(when);
    } catch {}
  }
}

// Gives voice `v`'s feeds the audio nodes for the pieces decoded so far that
// sound soon. A context that renders offline takes everything at once. A
// piece that was not decoded by its moment joins late, part-way in: other
// layers are not held back for it.
export function feedVoice(v: Voice | LoopVoice, ctx: BaseAudioContext) {
  const live = !offline(ctx),
    now = ctx.currentTime ?? 0;
  for (const f of ('feeds' in v ? v.feeds : [])) {
    const r = f.stream.rate;
    for (;;) {
      const run = clipRun(f.w, r, f.cursor);
      if (!run || (f.stream.total != null && run.from >= f.stream.total)) break;
      const when = moment(f, f.cursor, ctx.sampleRate);
      if (live && when > now + FEED_AHEAD) break;
      if (live && when < now) {
        f.cursor += Math.max(1, Math.ceil((now + JOIN - when) * r));
        continue;
      }
      const piece = f.stream.find(run.from);
      if (!piece) break;
      const inside = run.from - piece.start,
        frames = Math.min(run.frames, piece.frames - inside);
      if (frames <= 0) break;
      const s = ctx.createBufferSource();
      s.buffer = piece.buffer;
      s.connect(f.into);
      // To the piece's own end unless the clip stops short of it.
      if (inside + frames < piece.frames) s.start(when, inside / r, frames / r);
      else s.start(when, inside / r);
      s.onended = () => {
        for (const list of [v.sources, f.sources ?? []]) {
          const i = list.indexOf(s);
          if (i >= 0) list.splice(i, 1);
        }
      };
      v.sources.push(s);
      f.sources?.push(s);
      f.cursor += frames;
    }
  }
}

// Feeds every voice: one that fails is reported, once (`reported` holds the
// voices told of), and the others are fed all the same.
export function feedEach<T extends object>(voices: Iterable<T>, feed: (voice: T) => void, report: (error: unknown, voice: T) => void, reported = new WeakSet<T>()) {
  for (const v of voices) {
    try {
      feed(v);
    } catch (e) {
      if (reported.has(v)) continue;
      reported.add(v);
      try {
        report(e, v);
      } catch {}
    }
  }
}
