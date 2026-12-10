import { ancestors, list } from "../../audio/wwise.ts";
import { PLAYLIST, SWITCH } from "../model.ts";
import { impliedSync } from "../advisor.ts";
import { copySync } from "../session/sync.ts";
import type { MusicSession } from "../session/session.ts";
import { musicEvents } from "./links.ts";

export function components(edges: Map<number, Set<number>>) {
  const order = new Map<number, number>(),
    low = new Map<number, number>();
  const stack: number[] = [],
    active = new Set<number>(),
    groups: number[][] = [];
  function visit(id: number) {
    const index = order.size;
    order.set(id, index);
    low.set(id, index);
    stack.push(id);
    active.add(id);
    for (const next of edges.get(id) ?? []) {
      if (!order.has(next)) {
        visit(next);
        low.set(id, Math.min(low.get(id)!, low.get(next)!));
      } else if (active.has(next)) low.set(id, Math.min(low.get(id)!, order.get(next)!));
    }
    if (low.get(id) === index) {
      const group: number[] = [];
      let member;
      do {
        member = stack.pop()!;
        active.delete(member);
        group.push(member);
      } while (member !== id);
      groups.push(group);
    }
  }
  for (const id of edges.keys()) if (!order.has(id)) visit(id);
  return groups;
}
export function describeFamily(id: number, edges: Map<number, Set<number>>, openings?: number[]) {
  const groups = components(edges),
    owner = new Map(groups.flatMap((g, i) => g.map((id) => [id, i] as const)));
  const incoming = new Set<number>();
  for (const [from, links] of edges)
    for (const to of links) if (owner.get(from) !== owner.get(to)) incoming.add(owner.get(to)!);
  const loops = groups.filter((g) => g.length > 1 || edges.get(g[0])?.has(g[0]));
  const sources = groups.filter((_, i) => !incoming.has(i));
  const starts = groups.length === 1 && loops.length ? [] : (openings ?? sources.flat());
  return { id, members: [...edges.keys()], loops, starts, sources };
}
const cached = new WeakMap<MusicSession, {
  root: MusicSession["musicRoot"];
  baseline: MusicSession["baseline"];
  index: ReturnType<typeof buildFamilies>;
}>();
export function families(session: MusicSession) {
  const found = cached.get(session);
  if (found && found.root === session.musicRoot && found.baseline === session.baseline) return found.index;
  const index = buildFamilies(session);
  cached.set(session, { root: session.musicRoot, baseline: session.baseline, index });
  return index;
}
export function localSongs(session: MusicSession, origin: number) {
  const index = families(session);
  const chain = ancestors(origin, session.nodes);
  const family =
    chain.find((id) => index.has(id)) ??
    chain.find((id) => session.nodes[id]?.type === SWITCH && id !== session.musicRoot) ??
    origin;
  return (segment: number) => ancestors(segment, session.nodes).includes(family);
}
function buildFamilies(session: MusicSession) {
  const catalog = session.catalog;
  const events = new Map<number, [number, number][]>();
  for (const segment of catalog.segments.keys()) {
    if (!catalog.segment(segment).events.length || catalog.silent(segment)) continue;
    const source = ancestors(segment, catalog.nodes);
    if (session.musicRoot == null || !source.includes(session.musicRoot)) continue;
    const target = source.find((id) => catalog.nodes[id].type === PLAYLIST) ?? segment;
    const sync = copySync(impliedSync(segment, catalog.nodes, session.baseline, session.settings));
    for (const next of musicEvents(session, { target, segment, sync })) {
      const destination = ancestors(next.segment, catalog.nodes);
      const family = source.find((id) => destination.includes(id));
      if (family == null) continue;
      const from = source[source.indexOf(family) - 1],
        to = destination[destination.indexOf(family) - 1];
      if (from == null || to == null) continue;
      if (!events.has(family)) events.set(family, []);
      events.get(family)!.push([from, to]);
    }
  }
  const result = new Map<number, ReturnType<typeof describeFamily>>();
  for (const [key, node] of Object.entries(catalog.nodes)) {
    const id = Number(key);
    if (node.type !== PLAYLIST && node.type !== SWITCH) continue;
    if (session.musicRoot == null || !ancestors(id, catalog.nodes).includes(session.musicRoot)) continue;
    if (node.type === PLAYLIST) {
      const table = new Map([...catalog.followers(id)].filter(([id]) => catalog.audible(id)));
      if (table.size < 2) continue;
      const edges = new Map([...table].map(([from, next]) => [from, new Set(next.keys())]));
      result.set(
        id,
        describeFamily(
          id,
          edges,
          [...catalog.openings(id).keys()].filter((i) => catalog.audible(i)),
        ),
      );
    } else if (node.type === SWITCH) {
      const children = (node.children ?? []).filter((i) => catalog.audible(i));
      const edges = new Map(children.map((c) => [c, new Set<number>()]));
      const side = (ids: number[]) =>
        ids.includes(-1)
          ? children
          : [...new Set(ids.flatMap((i) => ancestors(i, catalog.nodes).filter((a) => edges.has(a))))];
      for (const rule of list(node.pRules?.AkMusicTransitionRule)) {
        const src = list(rule.srcID),
          dst = list(rule.dstID);
        if (!(src.some((i) => i !== -1) && dst.some((i) => i !== -1)) && !rule.AkMusicTransitionObject?.segmentID)
          continue;
        for (const from of side(src)) for (const to of side(dst)) if (from !== to) edges.get(from)!.add(to);
      }
      for (const [from, to] of events.get(id) ?? []) if (edges.has(to)) edges.get(from)?.add(to);
      if ([...edges.values()].some((v) => v.size)) result.set(id, describeFamily(id, edges));
    }
  }
  return result;
}
