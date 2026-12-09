import type { Swap } from "./engine-policy.ts";
import type { Voice, Feed, Stretch, PreparedClip, ClipWindow } from "../../types/player.d.ts";
// A switch track's sub-tracks in a Player voice (src/audio/engine.ts): which
// stretches each plays as swaps come and go, and the fades of the gain each
// sub-track plays through. Book-keeping only: the audio graph is the
// player's, reached through `graph`:
//
//   window(c, s)      where clip `c` plays in stretch { from, until }
//   clips(track, take) the clips of a sub-track (Player.subTrack)
//   add(c, w, s)      a feed for clip `c` over window `w` in stretch `s`,
//                     through its sub-track's gain
//   drop(f)           takes a feed out of the voice
//   cut(f, frames)    stops a feed's audio `frames` into its window
//   automate(param, points, now)
//
// The voice keeps `switched` (switch track ids), `stretches` ("track|take|
// from" → { track, take, from, until, gain, feeds }) and `takeGains`
// ("track|take" → { node, stamp }).
import { takeStretches } from "./engine-policy.ts";
import { takeOf } from "../../public/music-logic.ts";

export const takeKey = (track: number, take: number) => track + "|" + take;

// The stretches voice `v`'s switch tracks play given `swaps` [{ track, take,
// out, in }], by key.
export function wantedStretches(v: Voice, swaps: Swap[]) {
  const wanted = new Map<string, Stretch>();
  for (const id of v.switched) {
    const track = v.segment.tracks.find((t) => t.id === id),
      own = swaps.filter((s) => s.track === id);
    for (const s of takeStretches(takeOf(track!, v.prepared.takes), own, v.start, v.end))
      wanted.set(takeKey(id, s.take) + "|" + s.from, { ...s, track: id });
  }
  return wanted;
}

// A stretch already playing keeps its feeds, and only its end moves; one no
// longer wanted is dropped; a new one gets its clips. Then each sub-track's
// gain follows the fades of all its stretches from `now`.
interface StretchGraph {
  window(clip: PreparedClip, span: { from: number; until?: number }): ClipWindow;
  clips(track: number, take: number): PreparedClip[];
  add(clip: PreparedClip, window: ClipWindow, stretch: Stretch): Feed;
  drop(feed: Feed): void;
  cut(feed: Feed, frames: number): void;
  automate(param: AudioParam, points: Stretch['gain'], now: number): void;
}

export function restretch(v: Voice, swaps: Swap[], now: number, graph: StretchGraph) {
  v.swaps = swaps;
  const wanted = wantedStretches(v, swaps);
  for (const [key, s] of v.stretches)
    if (!wanted.has(key)) {
      v.stretches.delete(key);
      for (const f of s.feeds) graph.drop(f);
    }
  for (const [key, s] of wanted) {
    const had = v.stretches.get(key);
    if (had) {
      had.gain = s.gain;
      if (had.until !== s.until) {
        had.until = s.until;
        for (const f of had.feeds) moveEnd(f, graph.window(f.clip, had), graph);
      }
      continue;
    }
    const feeds = [];
    for (const c of graph.clips(s.track, s.take)) {
      // A clip the stretch's end leaves out now is kept: the end may move.
      if (c.stream.failed || !(graph.window(c, { from: s.from }).len > 0)) continue;
      feeds.push(graph.add(c, graph.window(c, s), s));
    }
    v.stretches.set(key, { ...s, feeds });
  }
  retake(v, now, graph.automate);
}

// Feed `f` gets window `w`, its stretch's end having moved. Audio already
// started past the new end stops there (its fade-out is over by then), or it
// would play on under the sub-track's gain and double the stretch that brings
// the sub-track back. Should the end move later again, feeding goes on from
// there.
export function moveEnd(f: Feed, w: ClipWindow, graph: Pick<StretchGraph,'cut'>) {
  f.w = w;
  const end = Math.max(0, Math.round(w.len * f.stream.rate));
  if (f.cursor <= end) return;
  f.cursor = end;
  graph.cut(f, end);
}

// Points each sub-track's gain at the fades of its stretches, in order, or
// holds it open when it has none; a gain whose points are unchanged is left
// alone.
export function retake(v: Voice, now: number, automate: StretchGraph['automate']) {
  for (const [key, g] of v.takeGains) {
    const points = [...v.stretches.values()]
      .filter((s) => takeKey(s.track, s.take) === key)
      .sort((a, b) => a.from - b.from)
      .flatMap((s) => s.gain);
    const stamp = JSON.stringify(points);
    if (stamp === g.stamp) continue;
    g.stamp = stamp;
    automate(g.node.gain, points.length ? points : [[now, 1, true]], now);
  }
}
