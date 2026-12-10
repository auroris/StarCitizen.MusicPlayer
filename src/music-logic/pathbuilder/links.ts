import { choices, type Choice } from "../advisor.ts";
import { ancestors, list } from "../../audio/wwise.ts";
import type { EngineNote } from "../engine/engine.ts";
import type { MusicSession } from "../session/session.ts";
import type { SessionEntry, Destination } from "../../../types/music-session.d.ts";
import { applyEffects, resolve, eventEffects } from "../model.ts";
import { copySync, applySync, type SyncState } from "../session/sync.ts";

export type Kind = "plays" | "event" | "written" | "other";
export interface Piece {
  segment: number;
  target: number;
  sync: SyncState;
}
export interface Link extends Piece {
  from: number;
  kind: Kind;
  cost: number;
  option?: string;
  label?: string;
  bridge?: number;
  rest?: number;
  inputs?: NonNullable<Destination["inputs"]>;
}
export function musicEvents(s: MusicSession, { segment, target, sync }: Piece) {
  const result: Link[] = [];
  if (s.musicRoot == null) return result;
  let after = copySync(sync);
  for (const cue of s.catalog.segment(segment).events) {
    const effects = eventEffects(cue.event, s.nodes).filter((e) => e.kind === "group" || e.kind === "parameter");
    if (!effects.length) continue;
    after = applyEffects(after, effects, s.settings);
    const to = resolve(s.musicRoot, s.nodes, after, s.settings).target;
    if (to != null && to !== target)
      for (const id of s.catalog.openings(to).keys())
        if (s.catalog.audible(id))
          result.push({ from: segment, segment: id, target: to, sync: copySync(after), kind: "event", cost: 0 });
  }
  return result;
}
function automaticLinks(s: MusicSession, piece: Piece, entry?: SessionEntry) {
  const { segment, target } = piece,
    catalog = s.catalog;
  const result: Link[] = [];
  const engine = entry && s.timeline?.engine,
    lane = engine && s.musicRoot != null ? engine.lane(s.musicRoot) : null;
  const queued = engine?.voice(lane?.next);
  const candidates = new Set<number>();
  if (queued?.role === "playlist") {
    const draws = lane?.cursor && engine && !queued.committed && !lane.pending && !lane.ahead.length
      ? s.catalog.successors(lane.cursor.spec, lane.cursor.count - 1, k => engine.rng(k)).keys()
      : [queued.segment];
    for (const id of draws) {
      if (catalog.silent(id)) {
        for (const to of catalog.followers(target).get(id)?.keys() ?? []) candidates.add(to);
      } else candidates.add(id);
    }
  }
  for (const [to, rest] of catalog.followers(target).get(segment) ?? [])
    if (!engine || candidates.has(to))
      result.push({ ...piece, from: segment, segment: to, kind: "plays", cost: 0, rest });
  const events = musicEvents(s, piece);
  if (!engine || !events.length) return result.concat(events);
  const source = engine.voice(entry!.voice);
  if (!source) return result;
  const audibleEntry = (n: EngineNote) => n.kind === "pieceEntered" && n.root === s.musicRoot &&
    n.voiceKind === "segment" && !catalog.silent(n.segment);
  const next = engine.preview([], {
    until: Math.max(engine.time, source.exitAt, source.stopAt) + 1,
    stop: audibleEntry,
  }).notes.find(audibleEntry);
  if (next?.kind === "pieceEntered") {
    if (next.target !== target) result.length = 0;
    result.push(...events.filter(e => e.target === next.target && e.segment === next.segment));
  }
  return result;
}
export function links(s: MusicSession, piece: Piece, entry?: SessionEntry, alternatives?: Choice[]) {
  const result = automaticLinks(s, piece, entry);
  if (s.musicRoot == null) return result;
  const { segment, sync } = piece, catalog = s.catalog, engine = entry && s.timeline?.engine;
  const source = ancestors(segment, s.nodes);
  const options: Destination[] = entry
    ? entry.options.flatMap((o) => entry.choices.get(o.id) ?? [])
    : (alternatives ??
      choices(s.musicRoot, s.nodes, sync, s.settings, { audible: (id) => catalog.audible(id), bundles: s.bundles }));
  for (const option of options) {
    const inputs = option.inputs ?? { groups: Object.fromEntries(option.changes), parameters: {} };
    const next = applySync(copySync(sync), inputs);
    const files = option.file
      ? [option.file]
      : catalog.destinationOpenings(segment, option.target, engine?.playlistState(option.target));
    for (const file of files) {
      const id = file.segment;
      const rule = catalog.rule(segment, file.probe)?.rule;
      const bridge = rule?.AkMusicTransitionObject?.segmentID;
      if (!list(rule?.srcID).some(id => source.includes(id))) continue;
      const destination = ancestors(file.probe, s.nodes);
      if (!list(rule?.dstID).some(id => destination.includes(id))) continue;
      const audible = catalog.audible(id) ? [[id, 0]] : [...(catalog.followers(option.target).get(id) ?? [])];
      for (const [to, rest] of audible)
        result.push({
          from: segment,
          segment: to,
          target: option.target,
          sync: next,
          bridge,
          rest,
          inputs,
          kind: "written",
          option: option.id,
          label: option.groupName + ": " + option.label,
          cost: Object.keys(inputs.groups).length + Object.keys(inputs.parameters).length,
        });
    }
  }
  return result;
}
