// The whole page, on the app's state: the header; the Library's workspace
// (track list once there is music, the desk behind the catalog gate, the
// Versions pane); Music Logic; and the dialogs (Manage versions, once the
// host has it, and Export). app.ts builds what the parts are given.
import type { ReadonlySignal } from "@preact/signals-core";
import type { ExportStore } from "../../state/exporter.ts";
import type { LiveUI } from "../live/MusicLogic/context.ts";
import { useAppState } from "../app-context.ts";
import { Header } from "../shell/Header/Header.tsx";
import { Workspace } from "../shell/Workspace/Workspace.tsx";
import { CatalogGate } from "../shell/CatalogGate/CatalogGate.tsx";
import { TrackList, type TrackListProps } from "../library/TrackList/TrackList.tsx";
import { LibraryDetail, type LibraryDetailProps } from "../library/LibraryDetail/LibraryDetail.tsx";
import { LibraryVersionsPane, type LibraryVersionsPaneProps } from "../library/VersionsPane/VersionsPane.tsx";
import { MusicLogic } from "../live/MusicLogic/MusicLogic.tsx";
import { NO_GAME_STATE } from "../live/setup.ts";
import { VersionManager } from "../versions/VersionManager/VersionManager.tsx";
import { ExportDialog } from "../versions/ExportDialog/ExportDialog.tsx";
import { MusicLogicRegion } from "../live/MusicLogicRegion/MusicLogicRegion.tsx";

export interface AppProps {
  trackList: TrackListProps;
  detail: LibraryDetailProps;
  versionsPane: LibraryVersionsPaneProps;
  versionsOpen: ReadonlySignal<boolean>;
  /** Music Logic's view once it is built; null where it needs game state it lacks. */
  live: ReadonlySignal<LiveUI | null | undefined>;
  exporter: ExportStore;
}

export function App(props: AppProps) {
  return (
    <>
      <Header />
      <AppWorkspace {...props} />
      <LiveSection live={props.live} />
      <Dialogs exporter={props.exporter} />
    </>
  );
}

function AppWorkspace({ trackList, detail, versionsPane, versionsOpen }: AppProps) {
  const { catalog } = useAppState();
  const status = catalog.status.value;
  return (
    <Workspace versionsOpen={versionsOpen}
      tracks={(status === "ready" || status === "empty") && <TrackList {...trackList} />}
      desk={<CatalogGate><LibraryDetail {...detail} /></CatalogGate>}
      versions={<LibraryVersionsPane {...versionsPane} />} />
  );
}

function LiveSection({ live }: { live: AppProps["live"] }) {
  const { shell } = useAppState();
  const ui = live.value;
  return (
    <MusicLogicRegion hidden={!shell.liveShown.value} empty={ui === null ? NO_GAME_STATE : undefined}>
      {ui && <MusicLogic {...ui} />}
    </MusicLogicRegion>
  );
}

function Dialogs({ exporter }: { exporter: ExportStore }) {
  const manager = useAppState().shell.versionManager.value;
  return (
    <>
      {manager && <VersionManager {...manager} />}
      <ExportDialog exporter={exporter} />
    </>
  );
}
