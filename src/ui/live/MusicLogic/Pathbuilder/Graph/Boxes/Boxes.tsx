import { useMemo, useRef, useState } from "preact/hooks";
import { useLive } from "../../../context.ts";
import { useFrame } from "../../../../../use-frame.ts";
import { buttonProps } from "../../../../../primitives/Button/Button.tsx";
import { ancestors } from "../../../../../../audio/wwise.ts";
import type { Graph } from "../../../../../../music-logic/pathbuilder/expand.ts";
import type { families } from "../../../../../../music-logic/pathbuilder/families.ts";
import type { Piece, Link } from "../../../../../../music-logic/pathbuilder/links.ts";
import type { Hop } from "../../../../../../music-logic/session/route.ts";
import { trimSharedPrefix, type layout } from "../../model.ts";
import * as styles from "./Boxes.module.css";

export function Boxes({
  graph,
  geometry,
  index,
  route,
  current,
  root,
  preview,
  select,
  choose,
  hover,
}: {
  graph: Graph;
  geometry: ReturnType<typeof layout>;
  index: ReturnType<typeof families>;
  route: Hop[];
  current: Piece | null;
  root: Piece | null;
  preview: Link[];
  select(piece: Piece): void;
  choose(id: number): void;
  hover(id: number | null): void;
}) {
  const { live, moving } = useLive(),
    s = live.pathbuilder.session();
  const e = s?.entries?.[live.structure.field("current").value?.index ?? -1];
  const [focus, roam] = useState<number | null>(null);
  const progress = useRef<HTMLProgressElement>(null);
  useFrame(() => {
    if (progress.current) progress.current.value = moving().current ?? 0;
  });
  const name = (id: number) => s?.trackName(graph.boxes.get(id)?.target ?? null, id) ?? String(id);
  const shortNames = useMemo(() => {
    const ids = [...graph.boxes.keys()];
    const { short } = trimSharedPrefix(ids.map((id) => name(id)));
    return new Map(ids.map((id, i) => [id, short[i]]));
  }, [graph, s]);
  const outgoingById = useMemo(() => {
    const byId = new Map<number, Link[]>();
    for (const link of graph.edges) {
      if (!byId.has(link.from)) byId.set(link.from, []);
      byId.get(link.from)!.push(link);
    }
    return byId;
  }, [graph]);
  return (
    <>
      {[...graph.boxes.values()].map((box) => {
        const id = box.segment,
          p = geometry.positions.get(id)!,
          step = route.findIndex((h) => h.segment === id);
        const outgoing = outgoingById.get(id) ?? [],
          lineage = ancestors(id, s!.nodes),
          family = lineage.find((i) => index.has(i)),
          chainStart = family != null && index.get(family)!.starts.some((i) => lineage.includes(i));
        const marks = [
          current?.segment === id && "Playing",
          step >= 0 && "On route, step " + (step + 1) + " of " + route.length,
          chainStart && "Chain start",
          box.repeats && "Repeats",
          ...outgoing
            .filter((l) => geometry.positions.get(l.segment)!.x < p.x)
            .map((l) => "Loops back to " + name(l.segment)),
          box.hidden && "+" + box.hidden,
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <button
            {...buttonProps({ class: styles.box })}
            key={id}
            data-song={id}
            style={{ left: p.x + "px", top: p.y + "px" }}
            title={name(id)}
            aria-pressed={step >= 0}
            aria-current={id === current?.segment ? "true" : undefined}
            aria-label={[name(id), marks].filter(Boolean).join(", ")}
            aria-description={outgoing.map((l) => name(l.segment) + " · " + (l.label ?? l.kind)).join("; ")}
            data-preview={preview.some((l) => l.segment === id)}
            tabIndex={id === (focus != null && graph.boxes.has(focus) ? focus : root?.segment) ? 0 : -1}
            onFocus={() => roam(id)}
            onPointerEnter={() => hover(id)}
            onPointerLeave={() => hover(null)}
            onClick={() => choose(id)}
            onKeyDown={(ev) => {
              if (ev.key === "Enter" && ev.shiftKey) {
                ev.preventDefault();
                select(box);
                return;
              }
              let dest: number | undefined;
              if (ev.key === "Home") dest = current?.segment ?? root?.segment;
              else if (["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown"].includes(ev.key)) {
                const dx = Number(ev.key === "ArrowRight") - Number(ev.key === "ArrowLeft"),
                  dy = Number(ev.key === "ArrowDown") - Number(ev.key === "ArrowUp");
                dest = [...geometry.positions]
                  .filter(([, q]) => (q.x - p.x) * dx + (q.y - p.y) * dy > 0)
                  .sort(([, a], [, b]) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0]?.[0];
              } else return;
              ev.preventDefault();
              ev.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[data-song="' + dest + '"]')?.focus();
            }}
          >
            {current?.segment === id && (
              <progress class={styles.progress} ref={progress} max={e?.duration || 1} aria-hidden="true" />
            )}
            <strong data-heard={s?.entries.some((entry) => entry.segmentId === id && entry.index !== e?.index)}>
              {shortNames.get(id) ?? name(id)}
            </strong>
          </button>
        );
      })}
    </>
  );
}
