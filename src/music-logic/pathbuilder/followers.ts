import type { PlaylistItem } from "../../../types/catalog.d.ts";
import { list } from "../../audio/wwise.ts";

// All legal adjacencies, before the live cursor narrows a random or step group.
export function playlistFollowers(root: PlaylistItem | undefined, rest: (id: number) => number | null) {
  const pairs = new Map<number, Set<number>>();
  function join(last: number[], first: number[]) {
    for (const id of last) {
      const next = pairs.get(id) ?? new Set<number>();
      for (const to of first) next.add(to);
      pairs.set(id, next);
    }
  }
  function visit(item: PlaylistItem): { first: number[]; last: number[] } {
    const loops = Number(item.Loop) !== 1 || !!Number(item.LoopMin) || !!Number(item.LoopMax);
    if (item.SegmentID) {
      const ids = [item.SegmentID];
      join(ids, loops ? ids : []);
      return { first: ids, last: ids };
    }
    const kids = list(item.pPlayList?.AkMusicRanSeqPlaylistItem)
      .map(visit)
      .filter((k) => k.first.length);
    const type = item.eRSType?.label;
    for (const [i, a] of kids.entries()) {
      if (type === "ContinuousRandom" || type === "StepRandom") {
        if (type === "ContinuousRandom" || loops)
          for (const [j, b] of kids.entries())
            if (
              i !== j ||
              (loops && kids.length === 1) ||
              (!Number(item.wAvoidRepeatCount) && (loops || !Number(item.bIsShuffle)))
            )
              join(a.last, b.first);
      } else if (loops || (type !== "StepSequence" && i + 1 < kids.length)) {
        join(a.last, kids[(i + 1) % kids.length].first);
      }
    }
    if (type !== "StepSequence" && type !== "StepRandom" && type !== "ContinuousRandom")
      return { first: kids[0]?.first ?? [], last: kids.at(-1)?.last ?? [] };
    return { first: kids.flatMap((k) => k.first), last: kids.flatMap((k) => k.last) };
  }
  if (root) visit(root);
  const result = new Map<number, Map<number, number>>();
  for (const [from, next] of pairs) {
    const reachable = new Map<number, number>();
    const visited = new Map<number, number>();
    function follow(id: number, elapsed: number) {
      if ((visited.get(id) ?? Infinity) <= elapsed) return;
      visited.set(id, elapsed);
      const duration = rest(id);
      if (duration === null) reachable.set(id, elapsed);
      else for (const to of pairs.get(id) ?? []) follow(to, elapsed + duration);
    }
    for (const id of next) follow(id, rest(from) ?? 0);
    result.set(from, reachable);
  }
  return result;
}
