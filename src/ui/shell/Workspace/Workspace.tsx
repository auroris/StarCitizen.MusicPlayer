// The Library's workspace: the track list (`tracks`) in a sidebar that can
// be folded away and resized (the layout store), the desk (`desk`), and the
// Versions pane (`versions`), which the workspace makes room for while it
// is open (`versionsOpen`). What is folded away or closed is inert.
import { useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { ReadonlySignal } from "@preact/signals-core";
import { useAppState } from "../../app-context.ts";
import { SidebarDivider } from "./SidebarDivider/SidebarDivider.tsx";

export function Workspace({ tracks, desk, versions, versionsOpen }: {
  tracks: ComponentChildren; desk: ComponentChildren; versions: ComponentChildren; versionsOpen: ReadonlySignal<boolean>;
}) {
  const { layout } = useAppState();
  const main = useRef<HTMLElement | null>(null), sidebar = useRef<HTMLElement | null>(null), pane = useRef<HTMLElement | null>(null);
  const collapsed = layout.sidebarCollapsed.value, width = layout.sidebarWidth.value, open = versionsOpen.value;
  const classes = [collapsed && "sidebar-collapsed", open && "versions-open"].filter(Boolean).join(" ");
  return (
    <main id="workspace" ref={main} class={classes || undefined} style={width === null ? undefined : { "--sidebar-width": width + "px" }}>
      <aside id="sidebar" aria-label="Track list" ref={sidebar} inert={collapsed}>
        <div id="track-list">{tracks}</div>
        <SidebarDivider layout={layout} workspace={main} sidebar={sidebar} versions={pane} />
      </aside>
      <section id="desk">{desk}</section>
      <aside id="versions-pane" aria-label="Versions and shared cues" ref={pane} inert={!open}>{versions}</aside>
    </main>
  );
}
