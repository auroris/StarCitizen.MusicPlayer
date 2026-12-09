// The catalog the local server serves (server.ts's, and the exported-catalog
// site's).
import { CATALOG_VERSION } from "../catalog/catalog-format.ts";
import type { Catalog } from "../../types/catalog.d.ts";
import type { LoadedCatalog } from "../../types/hosts.d.ts";
export const CATALOG_UNAVAILABLE =
  "Catalog unavailable. Set SC_MUSIC_CATALOG or run npm run extract.";

// The catalog the local server serves under /data/ (an `npm run extract`
// export). `fetch` and `wemSource` are injectable for tests.
export async function loadServedCatalog({
  fetch = globalThis.fetch,
  wemSource = () => import("../audio/wem-source.ts"),
}: { fetch?: typeof globalThis.fetch; wemSource?: () => Promise<typeof import("../audio/wem-source.ts")> } = {}): Promise<LoadedCatalog> {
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
  if (manifest.recordings === "wem") (await wemSource()).useWemRecordings(media);
  const gameSync = manifest.gameSync ? await get<Catalog["gameSync"]>(manifest.gameSync) : undefined;
  return { events, media, nodes, segmentList, gameSync, channel, build, setupComparison: undefined, audioAvailable: true };
}
