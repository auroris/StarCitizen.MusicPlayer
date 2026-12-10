// The track list's edge: dragged, or moved with Left and Right while
// focused, it sets the list's width (the layout store), within what the
// workspace has room for. Its range follows the workspace as it resizes.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import { SIDEBAR_MIN, sidebarMax, type Layout } from "../../../../state/layout.ts";
import * as styles from "./SidebarDivider.module.css";

type Box = RefObject<HTMLElement | null>;

export function SidebarDivider({ layout, workspace, sidebar, versions }: { layout: Layout; workspace: Box; sidebar: Box; versions: Box }) {
  const [range, setRange] = useState({ max: SIDEBAR_MIN, now: SIDEBAR_MIN });
  const grab = useRef(0);
  useLayoutEffect(() => {
    const boxes = [workspace.current!, sidebar.current!, versions.current!];
    const update = () => setRange({ max: sidebarMax(boxes[0].clientWidth, boxes[2].offsetWidth), now: boxes[1].offsetWidth });
    const observer = new ResizeObserver(update);
    for (const box of boxes) observer.observe(box);
    update();
    return () => observer.disconnect();
  }, []);
  const resize = (width: number) => layout.resize(width, workspace.current!.clientWidth, versions.current!.offsetWidth);
  return (
    <div class={styles.root} role="separator" tabIndex={0} aria-label="Track list width" aria-orientation="vertical"
      aria-controls="sidebar" aria-valuemin={SIDEBAR_MIN} aria-valuemax={range.max} aria-valuenow={range.now}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        grab.current = event.clientX - sidebar.current!.offsetWidth;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        event.currentTarget.focus();
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(event.clientX - grab.current);
      }}
      onLostPointerCapture={() => layout.saveWidth(sidebar.current!.offsetWidth)}
      onKeyDown={(event) => {
        if (event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        resize(sidebar.current!.offsetWidth + (event.key === "ArrowRight" ? 16 : -16));
        layout.saveWidth(layout.sidebarWidth.peek()!);
      }} />
  );
}
