// The local catalog server's host (server.ts), which the exported-catalog
// site (build-catalog.ts) shares: the exported catalog under /data/, and
// page links. The site, built with SONG_SITE true, has song pages to follow
// and serves the encoder's WebAssembly compressed.
import type { Host } from "../../types/hosts.d.ts";
import { loadServedCatalog } from "../ui/shell/app-catalog.ts";

declare const SONG_SITE: boolean | undefined;
const songSite = typeof SONG_SITE !== "undefined" && SONG_SITE;

export const createServerHost = (): Host => ({
  kind: "server",
  loadCatalog: () => loadServedCatalog(),
  songRoutes: async () => (songSite ? (await import("/song-routes.js")).default : []),
  ...(songSite && { compressedEncoder: true }),
});
