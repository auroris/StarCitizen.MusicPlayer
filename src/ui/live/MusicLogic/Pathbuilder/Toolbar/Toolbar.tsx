import * as styles from "./Toolbar.module.css";
export function Toolbar({
  familyIds,
  label,
  browse,
  follow,
  toggleFollow,
  depth,
  onDepth,
  every,
  onEvery,
  zoom,
  zoomTo,
  fit,
  hasRoute,
  clear,
  begin,
}: {
  familyIds: number[];
  label(id: number): string;
  browse(page: "chains" | "entries", query?: string): void;
  follow: boolean;
  toggleFollow(): void;
  depth: number;
  onDepth(depth: number): void;
  every: boolean;
  onEvery(on: boolean): void;
  zoom: number;
  zoomTo(z: number): void;
  fit(): void;
  hasRoute: boolean;
  clear(): void;
  begin?: () => void;
}) {
  return (
    <div class={styles.tools}>
      <button
        onClick={() => {
          browse("chains");
        }}
      >
        Chains
      </button>
      {familyIds.map((id) => (
        <button
          key={id}
          onClick={() => {
            browse("chains", label(id));
          }}
        >
          {label(id)}
        </button>
      ))}
      <button
        onClick={() => {
          browse("entries");
        }}
      >
        Starting points
      </button>
      <button aria-pressed={follow} onClick={toggleFollow}>
        Follow playback
      </button>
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
      {begin && <button onClick={begin}>Begin here</button>}
    </div>
  );
}
