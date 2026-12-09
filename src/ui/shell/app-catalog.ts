import { CATALOG_VERSION } from "../../catalog/catalog-format.ts";
import type { Catalog } from "../../../types/catalog.d.ts";
import { createShell, type Shell } from "../../state/shell.ts";
// Where the app's catalog comes from: the desktop app or the browser build
// hand it over (`desktopMusic` / `browserMusic` on the window); the server
// build fetches the exported files under /data/.
export const CATALOG_UNAVAILABLE =
  "Catalog unavailable. Set SC_MUSIC_CATALOG or run npm run extract.";

// "LIVE / 4.1.0", skipping what is unknown.
export const gameVersionLabel = (channel: string | null | undefined, build: string | null | undefined) =>
  [channel, build].filter(value => value != null && value !== "").join(" / ");

// The modules only some catalogs need, loaded on demand. Literal paths: the
// browser build bundles them.
const modules = {
  desktopCatalog: () => import("./desktop-catalog.ts"),
  wemSource: () => import("../../audio/wem-source.ts"),
};

// { events, media, nodes, segmentList, gameSync, channel, build,
// setupComparison, audioAvailable }. The desktop app's startup tells `shell`
// (the header's store) how it goes. `win`, `fetch` and `load` (the modules
// above) are injectable for tests.
export async function loadCatalog({
  shell = createShell(),
  win = window,
  fetch = globalThis.fetch,
  load = modules,
}: { shell?: Pick<Shell, "busy" | "openVersions">; win?: Window; fetch?: typeof globalThis.fetch; load?: typeof modules } = {}) {
  if (win.desktopMusic || win.browserMusic) {
    const host = win.browserMusic ?? await (await load.desktopCatalog()).desktopCatalog(shell);
    const { events, media, objects: nodes, segments: segmentList, gameSync, channel, build, setupComparison, audioAvailable } = host;
    return { events, media, nodes, segmentList, gameSync, channel, build, setupComparison, audioAvailable };
  }

  const get = async <T>(name: string): Promise<T> => {
    const r = await fetch("/data/" + name);
    if (!r.ok) throw Error(CATALOG_UNAVAILABLE);
    return r.json();
  };
  const manifest = await get<{
    version: number; build: Catalog["build"]; channel: string; recordings?: string;
    events: string; media: string; objects: string; segments: string; gameSync?: string;
  }>("catalog.json");
  if (manifest.version !== CATALOG_VERSION) throw Error("Unsupported catalog version. Export the catalog again.");
  const { build, channel } = manifest;
  const [events, media, nodes, segmentList] = await Promise.all([
    get<Catalog["events"]>(manifest.events),
    get<Catalog["media"]>(manifest.media),
    get<Catalog["objects"]>(manifest.objects),
    get<Catalog["segments"]>(manifest.segments),
  ]);
  if (manifest.recordings === "wem") (await load.wemSource()).useWemRecordings(media);
  const gameSync = manifest.gameSync ? await get<Catalog["gameSync"]>(manifest.gameSync) : undefined;
  return { events, media, nodes, segmentList, gameSync, channel, build, setupComparison: undefined, audioAvailable: true };
}
