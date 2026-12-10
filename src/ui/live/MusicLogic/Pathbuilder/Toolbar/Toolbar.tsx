import { Button } from "../../../../primitives/Button/Button.tsx";
import { Segmented } from "../../../../primitives/Segmented/Segmented.tsx";
import * as styles from "./Toolbar.module.css";

export function Toolbar({
  familyIds,
  hasGraph = false,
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
  hasGraph?: boolean;
  label(id: number): string;
  browse(page: "graph" | "chains" | "entries" | number): void;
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
  const seen = new Set(["graph", "chains", "starting points"]);
  const families = familyIds.flatMap((id) => {
    const text = label(id)?.trim();
    if (!text || seen.has(text.toLowerCase())) return [];
    seen.add(text.toLowerCase());
    return [[String(id), text] as const];
  });
  return (
    <div class={styles.tools}>
      <Segmented
        label="Pathbuilder navigation"
        variant="timing"
        class={styles.navigation}
        options={[...(hasGraph ? [["graph", "Graph"] as const] : []), ["chains", "Chains"], ...families, ["entries", "Starting points"]]}
        value={String(selected)}
        onPick={(id) => browse(id === "graph" || id === "entries" || id === "chains" ? id : Number(id))}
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
      <Button size="icon" aria-label="Zoom out" onClick={() => zoomTo(zoom / 1.25)}>
        −
      </Button>
      <output>{Math.round(zoom * 100)}%</output>
      <Button size="icon" aria-label="Zoom in" onClick={() => zoomTo(zoom * 1.25)}>
        +
      </Button>
      <Button size="tiny" onClick={fit}>Fit</Button>
      <Button size="tiny" disabled={!hasRoute} onClick={clear}>
        Clear route
      </Button>
    </div>
  );
}
