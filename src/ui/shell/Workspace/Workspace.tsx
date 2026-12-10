// The Library's workspace: the track list (`tracks`) in a sidebar that can
// be folded away and resized (the layout store), the desk (`desk`), and the
// Versions pane (`versions`), which the workspace makes room for while it
// is open (`versionsOpen`). What is folded away or closed is inert.
import { useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { ReadonlySignal } from "@preact/signals-core";
import { useAppState } from "../../app-context.ts";
import { SidebarDivider } from "./SidebarDivider/SidebarDivider.tsx";
import { Sidebar } from "./Sidebar/Sidebar.tsx";
import * as styles from "./Workspace.module.css";

export function Workspace({ tracks, desk, versions, versionsOpen }: {
  tracks: ComponentChildren; desk: ComponentChildren; versions: ComponentChildren; versionsOpen: ReadonlySignal<boolean>;
}) {
  const { layout, shell } = useAppState();
  const main = useRef<HTMLElement | null>(null), sidebar = useRef<HTMLElement | null>(null), pane = useRef<HTMLElement | null>(null);
  const collapsed = layout.sidebarCollapsed.value, width = layout.sidebarWidth.value, open = versionsOpen.value;
  return (
    <main class={styles.root} hidden={shell.liveShown.value} ref={main} data-sidebar-collapsed={collapsed ? "" : undefined} data-versions-open={open ? "" : undefined} style={width === null ? undefined : { "--sidebar-width": width + "px" }}>
      <Sidebar side="tracks" box={sidebar} closed={collapsed}>
        <div class={styles.tracks}>{tracks}</div>
        <SidebarDivider layout={layout} workspace={main} sidebar={sidebar} versions={pane} />
      </Sidebar>
      {desk}
      <Sidebar side="versions" box={pane} closed={!open}>{versions}</Sidebar>
    </main>
  );
}
