import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "../Button/Button.tsx";
import * as styles from "./FloatingWindow.module.css";

type Bounds = { x: number; y: number; width: number; height: number };
const finite = (value: number | undefined, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

export function FloatingWindow({
  title,
  saved,
  remember,
  close,
  onKeyDown,
  children,
}: {
  onKeyDown?: (event: KeyboardEvent) => void;
  title: string;
  saved: Partial<Bounds>;
  remember(b: Bounds): void;
  close(): void;
  children: ComponentChildren;
}) {
  const root = useRef<HTMLElement>(null),
    [max, maximize] = useState(false);
  const clamp = (b: Bounds) => {
    const width = Math.min(innerWidth, Math.max(260, finite(b.width, innerWidth * 0.8))),
      height = Math.min(innerHeight, Math.max(180, finite(b.height, innerHeight * 0.8)));
    return {
      width,
      height,
      x: Math.max(0, Math.min(innerWidth - width, finite(b.x, innerWidth * 0.1))),
      y: Math.max(0, Math.min(innerHeight - height, finite(b.y, innerHeight * 0.1))),
    };
  };
  const [bounds, set] = useState(() =>
    clamp({
      x: finite(saved.x, innerWidth * 0.1),
      y: finite(saved.y, innerHeight * 0.1),
      width: finite(saved.width, innerWidth * 0.8),
      height: finite(saved.height, innerHeight * 0.8),
    }),
  );
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const resizing = useRef<{ bounds: Bounds; edge: string; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    root.current?.focus();
    const resize = () => set((b) => clamp(b));
    addEventListener("resize", resize);
    return () => removeEventListener("resize", resize);
  }, []);
  function save() {
    if (max || !root.current) return;
    const r = root.current.getBoundingClientRect(),
      b = clamp({ x: r.x, y: r.y, width: r.width, height: r.height });
    set(b);
    remember(b);
  }
  return (
    <section
      role="region"
      aria-label={title}
      onKeyDown={onKeyDown}
      tabIndex={-1}
      ref={root}
      class={styles.window}
      style={
        max
          ? { inset: 0, resize: "none" }
          : { left: bounds.x + "px", top: bounds.y + "px", width: bounds.width + "px", height: bounds.height + "px" }
      }
      onPointerMove={(ev) => {
        const r = resizing.current;
        if (!r) return;
        const dx = ev.clientX - r.x,
          dy = ev.clientY - r.y,
          b = r.bounds;
        const left = r.edge.includes("w") ? Math.min(b.x + b.width - 260, Math.max(0, b.x + dx)) : b.x;
        const top = r.edge.includes("n") ? Math.min(b.y + b.height - 180, Math.max(0, b.y + dy)) : b.y;
        const right = Math.min(innerWidth, b.x + b.width + (r.edge.includes("e") ? dx : 0));
        const bottom = Math.min(innerHeight, b.y + b.height + (r.edge.includes("s") ? dy : 0));
        set(clamp({ x: left, y: top, width: right - left, height: bottom - top }));
      }}
      onPointerUp={() => {
        if (!resizing.current) return;
        resizing.current = null;
        save();
      }}
      onPointerCancel={() => {
        resizing.current = null;
      }}
    >
      {!max &&
        ["n", "s", "w", "e", "nw", "ne", "sw", "se"].map((edge) => (
          <div
            key={edge}
            aria-hidden="true"
            class={styles.edge}
            data-edge={edge}
            onPointerDown={(ev) => {
              if (ev.button !== 0) return;
              resizing.current = { edge, bounds, x: ev.clientX, y: ev.clientY };
              ev.currentTarget.setPointerCapture(ev.pointerId);
            }}
          />
        ))}
      <header
        class={styles.head}
        onPointerDown={(e) => {
          if (max || e.button !== 0 || (e.target as Element).closest("button")) return;
          drag.current = { x: e.clientX, y: e.clientY, left: bounds.x, top: bounds.y };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) set(clamp({ ...bounds, x: d.left + e.clientX - d.x, y: d.top + e.clientY - d.y }));
        }}
        onPointerUp={() => {
          if (!drag.current) return;
          drag.current = null;
          save();
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <strong>{title}</strong>
        <Button size="tiny" onClick={() => maximize(!max)}>{max ? "Restore" : "Maximise"}</Button>
        <Button size="icon" aria-label={"Close " + title} onClick={close}>
          ×
        </Button>
      </header>
      {children}
    </section>
  );
}
