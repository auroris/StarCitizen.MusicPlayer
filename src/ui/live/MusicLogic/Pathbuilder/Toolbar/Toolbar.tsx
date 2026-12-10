import { Segmented } from "../../../../primitives/Segmented/Segmented.tsx";
import * as styles from "./Toolbar.module.css";
export function Toolbar({
  familyIds,
  label,
  browse,
  selected,
  depth,
  onDepth,
  every,
  onEvery,
  zoom,
  zoomTo,
  fit,
  hasRoute,
  clear,
}: {
  familyIds: number[];
  label(id: number): string;
  browse(page: "chains" | "entries" | number): void;
  selected: "chains" | "entries" | "graph" | number;
  depth: number;
  onDepth(depth: number): void;
  every: boolean;
  onEvery(on: boolean): void;
  zoom: number;
  zoomTo(z: number): void;
  fit(): void;
  hasRoute: boolean;
  clear(): void;
}) {
  const seen = new Set(["chains", "starting points"]);
  const families = familyIds.flatMap(id => {
    const text = label(id)?.trim();
    if (!text || seen.has(text.toLowerCase())) return [];
    seen.add(text.toLowerCase());
    return [[String(id), text] as const];
  });
  return (
    <div class={styles.tools}>
      <Segmented label="Pathbuilder navigation" variant="timing" class={styles.navigation}
        options={[["chains","Chains"], ...families, ["entries","Starting points"]]}
        value={String(selected)}
        onPick={id => browse(id === "entries" || id === "chains" ? id : Number(id))}
      />
      <label>
        Depth{" "}
        <input
          type="number"
          min={1}
          max={8}
          value={depth}
          onInput={(ev) => {
            const n = Math.min(8, Math.max(1, ev.currentTarget.valueAsNumber || 1));
            onDepth(n);
          }}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={every}
          onChange={() => {
            onEvery(!every);
          }}
        />{" "}
        Every way on
      </label>
      <button aria-label="Zoom out" onClick={() => zoomTo(zoom / 1.25)}>
        −
      </button>
      <output>{Math.round(zoom * 100)}%</output>
      <button aria-label="Zoom in" onClick={() => zoomTo(zoom * 1.25)}>
        +
      </button>
      <button onClick={fit}>Fit</button>
      <button disabled={!hasRoute} onClick={clear}>
        Clear route
      </button>
    </div>
  );
}
