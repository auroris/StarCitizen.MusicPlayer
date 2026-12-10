import { choiceSteps, type choices } from "../advisor.ts";
import { localSongs } from "./families.ts";
import { links, type Link, type Piece } from "./links.ts";
import type { MusicSession } from "../session/session.ts";
import type { SessionEntry } from "../../../types/music-session.d.ts";

export interface Box extends Piece {
  depth: number;
  repeats: boolean;
  hidden: number;
  onward?: number[];
}
export interface Graph {
  boxes: Map<number, Box>;
  edges: Link[];
}
export class Builder {
  private options = new Map<string, ReturnType<typeof choices>>();
  private cache = new Map<string, Link[]>();
  constructor(session: MusicSession) {
    this.session = session;
  }
  readonly session: MusicSession;
  private *expand(piece: Piece, entry?: SessionEntry) {
    if (entry) return links(this.session, piece, entry);
    const key = JSON.stringify([this.session.musicRoot, piece.target, piece.segment, piece.sync]);
    let found = this.cache.get(key);
    if (!found) {
      const s = this.session;
      const inputKey = JSON.stringify([s.musicRoot, piece.sync.groups, piece.sync.parameters]);
      let options = this.options.get(inputKey);
      if (!options && s.musicRoot != null) {
        options = yield* choiceSteps(s.musicRoot, s.nodes, piece.sync, s.settings, {
          audible: (id) => s.catalog.audible(id),
          bundles: s.bundles,
        });
        if (this.options.size >= 512) this.options.delete(this.options.keys().next().value!);
        this.options.set(inputKey, options);
      }
      found = links(s, piece, undefined, options);
      if (this.cache.size >= 512) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, found);
    }
    return found;
  }
  outgoing(piece: Piece, entry?: SessionEntry) {
    const expansion = this.expand(piece, entry);
    let result = expansion.next();
    while (!result.done) result = expansion.next();
    return result.value;
  }
  async scheduled(piece: Piece, signal: AbortSignal, entry?: SessionEntry) {
    const expansion = this.expand(piece, entry);
    let start = performance.now(),
      result = expansion.next();
    while (!result.done) {
      if (performance.now() - start >= 8) {
        await new Promise<void>((r) => setTimeout(r, 0));
        if (signal.aborted) return [];
        start = performance.now();
      }
      result = expansion.next();
    }
    return result.value;
  }
  async build(
    root: Piece,
    depth: number,
    every: boolean,
    signal: AbortSignal,
    publish: (graph: Graph) => void,
    entry?: SessionEntry,
    route: (Pick<Link, "segment" | "target" | "kind"> & Partial<Pick<Link, "sync">>)[] = [],
    origin = root.segment,
  ) {
    const local = localSongs(this.session, origin);
    const boxes = new Map<number, Box>(),
      edges: Link[] = [];
    const add = (p: Piece, d: number) => boxes.set(p.segment, { ...p, depth: d, repeats: false, hidden: 0 });
    add(root, 0);
    let tip = root;
    for (const hop of route) {
      if (signal.aborted) return;
      if (hop.kind !== "event" && hop.kind !== "plays" && hop.kind !== "written") break;
      const link = hop.sync
        ? { ...hop, sync: hop.sync, from: tip.segment, cost: 0 }
        : (await this.scheduled(tip, signal)).find(
            (l) => l.segment === hop.segment && l.target === hop.target && l.kind === hop.kind,
          );
      if (!link || !local(link.segment) || boxes.has(link.segment)) break;
      edges.push(link);
      add(link, boxes.size);
      tip = link;
    }
    const selectedDepth = boxes.size - 1;
    let layer = selectedDepth,
      slice = performance.now();
    for (const box of boxes.values()) {
      if (signal.aborted) return;
      if (box.depth < selectedDepth) continue;
      if (box.depth !== layer) {
        publish({ boxes: new Map(boxes), edges: [...edges] });
        layer = box.depth;
      }
      const seen = new Set<string>();
      const onward = new Set<number>();
      for (const link of await this.scheduled(box, signal, box.depth === 0 ? entry : undefined)) {
        if (!local(link.segment) || (!every && link.kind === "other")) continue;
        if (link.segment === box.segment) {
          box.repeats = true;
          continue;
        }
        onward.add(link.segment);
        const key = link.kind + "/" + link.segment;
        // Different selector values can reach the same file. Keep the cheaper command.
        if (seen.has(key)) {
          const i = edges.findIndex((e) => e.from === link.from && e.segment === link.segment && e.kind === link.kind);
          if (i >= 0 && edges[i].cost > link.cost) edges[i] = link;
          continue;
        }
        seen.add(key);
        if (box.depth >= selectedDepth + depth || (!boxes.has(link.segment) && boxes.size >= 150)) {
          box.hidden++;
          continue;
        }
        if (!boxes.has(link.segment)) add(link, box.depth + 1);
        edges.push(link);
      }
      box.onward = [...onward];
      if (performance.now() - slice >= 8) {
        await new Promise<void>((r) => setTimeout(r, 0));
        slice = performance.now();
      }
    }
    if (!signal.aborted) publish({ boxes, edges });
  }
}
