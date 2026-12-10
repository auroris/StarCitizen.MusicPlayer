import type { MusicSession } from "./session.ts";
import type { Link } from "../pathbuilder/links.ts";
import { localSongs } from "../pathbuilder/families.ts";
import { holdPick, pick } from "./picks.ts";
import { links } from "../pathbuilder/links.ts";

export type Hop = Pick<Link, "segment" | "target" | "kind"> & Partial<Pick<Link,"sync">>;
export type Route = { origin: number; entry: number; hops: Hop[]; held: string | null };
export function cancelRoute(s: MusicSession, reason = "") {
  if (s.route?.held && s.schedule.pickFor(s.route.entry) === s.route.held) s.schedule.release();
  s.route = null;
  s.routeStatus = reason;
  if (reason) s.note("route", reason);
}
export function setRoute(s: MusicSession, hops: Hop[]) {
  if (!hops.length && !s.route) return;
  const origin = s.route?.origin ?? s.entries[s.at().index]?.segmentId;
  if (hops.length) {
    if (origin == null) return;
    const local = localSongs(s, origin);
    if (!hops.every((hop) => local(hop.segment) && (hop.kind === "plays" || hop.kind === "event" || hop.kind === "written"))) return;
  }

  s.step("route");
  const same = s.route?.hops[0],
    next = hops[0];
  if (s.route && next && same?.segment === next.segment && same.kind === next.kind && same.target === next.target) {
    s.route.hops = hops.slice();
    return;
  }
  cancelRoute(s);
  if (!hops.length || !s.timeline) return;
  s.route = { origin: origin!, entry: s.at().index, hops: hops.slice(), held: null };
  s.schedule.release();
  arm(s);
}
function arm(s: MusicSession) {
  const route = s.route!,
    entry = s.entries[route.entry],
    hop = route.hops[0];
  const end = (reason: string) => cancelRoute(s, "Route ended early: " + reason);
  if (!entry) return end("the source piece is unavailable.");
  if (hop.kind !== "plays") {
    const options = links(s, { segment: entry.segmentId, target: entry.target!, sync: s.sync }, entry);
    const match = options.find(l => l.kind === hop.kind && l.target === hop.target && l.segment === hop.segment);
    if (!match) return end("the selected transition is unavailable.");
    if (match.option) {
      if (holdPick(s, entry.index, match.option)) route.held = match.option;
      else pick(s, entry.index, match.option, "soon", true);
    }
    return;
  }
  if (hop.kind === "plays") {
    const engine = s.timeline!.engine,
      lane = s.musicRoot != null ? engine.lane(s.musicRoot) : null;
    const next = engine.voice(lane?.next);
    const reaches = (id: number) =>
      id === hop.segment || (s.catalog.silent(id) && !!s.catalog.followers(hop.target).get(id)?.has(hop.segment));
    if (!next) return end("the playlist has no next piece.");
    if (reaches(next.segment)) return;
    if (!lane?.cursor || next.role !== "playlist" || next.committed || lane.pending || lane.ahead.length)
      return end("the next piece is already committed.");
    const found = [...s.catalog.successors(lane.cursor.spec, lane.cursor.count - 1, (k) => engine.rng(k))].find(
      ([id]) => reaches(id),
    );
    if (!found) return end("the playlist cannot draw the selected piece.");
    s.branch(s.timeline!.time);
    s.apply({
      type: "setGameSync",
      playlistPick: {
        root: lane.root,
        target: hop.target,
        segment: found[0],
        probe: found[0],
        draws: [],
        jumpDraws: [],
        forced: found[1],
      },
    });
  }
}
export function advanceRoute(s: MusicSession) {
  const route = s.route;
  if (!route || !s.timeline) return;
  const current = s.at().index;
  for (let i = route.entry + 1; i <= current; i++) {
    const e = s.entries[i];
    if (!e) continue;
    // A transition can promote and replace a queued voice in the same sample.
    if (i < current && s.entries[i + 1]?.enteredAt === e.enteredAt) continue;
    if (s.catalog.silent(e.segmentId)) {
      route.entry = i;
      if (route.hops[0].kind === "plays") arm(s);
      if (!s.route) return;
      continue;
    }
    if (e.segmentId !== route.hops[0].segment || e.target !== route.hops[0].target)
      return cancelRoute(s, "Route ended early: unexpected piece " + e.name + ".");
    route.hops.shift();
    route.held = null;
    route.entry = i;
    if (!route.hops.length) return cancelRoute(s, "Route complete.");
    arm(s);
    if (!s.route) return;
  }
}
