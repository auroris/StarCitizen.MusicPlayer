import type { Graph } from "../../../../../../music-logic/pathbuilder/expand.ts";
import type { Link } from "../../../../../../music-logic/pathbuilder/links.ts";
import type { layout } from "../../model.ts";
import * as styles from "./Links.module.css";

export function Links({
  graph,
  geometry,
  preview,
  segmentName,
}: {
  graph: Graph;
  geometry: ReturnType<typeof layout>;
  preview: Link[];
  segmentName(id: number): string;
}) {
  return (
    <svg width={geometry.width} height={geometry.height} aria-hidden="true" class={styles.arrows}>
      <defs>
        <marker id="pathbuilder-tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0 0L8 4L0 8Z" fill="currentColor" />
        </marker>
      </defs>
      {graph.edges.map((link) => {
        const a = geometry.positions.get(link.from)!,
          b = geometry.positions.get(link.segment)!;
        const back = b.x < a.x,
          side = b.x === a.x,
          x = a.x + 208,
          y = a.y + a.height / 2,
          end = side ? b.x + 208 : b.x,
          ey = b.y + b.height / 2;
        let arcY = 4;
        if (back) {
          let ceiling = Math.min(a.y, b.y);
          for (const p of geometry.positions.values())
            if (p.x >= b.x && p.x <= a.x) ceiling = Math.min(ceiling, p.y);
          arcY = Math.max(4, ceiling - 28);
        }
        const d = back
          ? `M${a.x + 104} ${a.y} C${a.x + 104} ${arcY} ${b.x + 104} ${arcY} ${b.x + 104} ${b.y}`
          : `M${x} ${y} C${x + 48} ${y} ${end + (side ? 48 : -48)} ${ey} ${end} ${ey}`;
        return (
          <g key={link.from + "-" + link.segment + "-" + link.kind} data-kind={link.kind} data-preview={preview.includes(link)}>
            <path
              d={d}
              fill="none"
              stroke="currentColor"
              strokeWidth={link.kind === "plays" ? 3 : 1.5}
              strokeDasharray={back ? "6 4" : undefined}
              markerEnd="url(#pathbuilder-tip)"
            />
            {link.kind === "event" && <circle cx={x} cy={y} r="4" fill="currentColor" />}
            {link.kind === "written" && link.label && (
              <text x={(x + end) / 2} y={(y + ey) / 2 - 4} textAnchor="middle">
                {link.label}
              </text>
            )}
            {!!link.bridge && (
              <text x={(x + end) / 2} y={(y + ey) / 2 + 10} textAnchor="middle">
                ◇ {segmentName(link.bridge)}
              </text>
            )}
            {!!link.rest && (
              <text x={(x + end) / 2} y={(y + ey) / 2 + 20} textAnchor="middle">
                {(link.rest / 48000).toFixed(1)} s rest
              </text>
            )}
            <title>
              {[link.label, link.bridge && segmentName(link.bridge), link.rest && link.rest / 48000 + " s rest"]
                .filter(Boolean)
                .join(" · ")}
            </title>
          </g>
        );
      })}
    </svg>
  );
}
