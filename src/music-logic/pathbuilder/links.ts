import type { MusicSession } from "../session/session.ts";
import type { SessionEntry, Destination } from "../../../types/music-session.d.ts";
import { choices, type Choice } from "../advisor.ts";
import { list } from "../../audio/wwise.ts";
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
export function links(s: MusicSession, piece: Piece, entry?: SessionEntry, alternatives?: Choice[]) {
  const { segment, target, sync } = piece,
    catalog = s.catalog;
  const result: Link[] = [];
  const engine = entry && s.timeline?.engine,
    lane = engine && s.musicRoot != null ? engine.lane(s.musicRoot) : null;
  const queued = engine?.voice(lane?.next);
  const liveNext =
    queued?.role === "playlist" && !catalog.silent(queued.segment) && lane?.cursor && engine
      ? queued.committed || lane.pending || lane.ahead.length
        ? new Set([queued.segment])
        : new Set(catalog.successors(lane.cursor.spec, lane.cursor.count - 1, (k) => engine.rng(k)).keys())
      : null;
  for (const [to, rest] of catalog.followers(target).get(segment) ?? [])
    if (!liveNext || liveNext.has(to))
      result.push({ ...piece, from: segment, segment: to, kind: "plays", cost: 0, rest });
  if (s.musicRoot == null) return result;
  result.push(...musicEvents(s, piece));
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
      const written =
        bridge || (list(rule?.srcID).some((id) => id !== -1) && list(rule?.dstID).some((id) => id !== -1));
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
          kind: written ? "written" : "other",
          label: option.groupName + ": " + option.label,
          cost: Object.keys(inputs.groups).length + Object.keys(inputs.parameters).length,
        });
    }
  }
  return result;
}
