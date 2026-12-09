// The desktop app's host: the catalog from the installation or a saved
// index through the preload bridge, versions managed, recordings read piece
// by piece over the scmusic: protocol, four at a time.
import type { Host } from "../../types/hosts.d.ts";
import { fetchPiece } from "../audio/recording-source.ts";

export const createDesktopHost = (): Host => ({
  kind: "desktop",
  async loadCatalog(state) {
    const { desktopCatalog } = await import("../ui/shell/desktop-catalog.ts");
    const host = await desktopCatalog(state.shell, state.catalog, state.status.say);
    const { events, media, objects: nodes, segments: segmentList, gameSync, channel, build, setupComparison, audioAvailable } = host;
    return { events, media, nodes, segmentList, gameSync, channel, build, setupComparison, audioAvailable };
  },
  pieceReader: { read: fetchPiece, atOnce: 4 },
  versions: { manage: true },
});
