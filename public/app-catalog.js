// Where the app's catalog comes from: the desktop app or the browser build
// hand it over (`desktopMusic` / `browserMusic` on the window); the server
// build fetches the exported files under /data/.
export const CATALOG_UNAVAILABLE =
  "Catalog unavailable. Set SC_MUSIC_CATALOG or run npm run extract.";

// "LIVE / 4.1.0", skipping what is unknown.
export const gameVersionLabel = (channel, build) =>
  [channel, build].filter(value => value != null && value !== "").join(" / ");

// The modules only some catalogs need, loaded on demand. Literal paths: the
// browser build bundles them.
const modules = {
  desktopCatalog: () => import("./desktop-catalog.js"),
  wemSource: () => import("./wem-source.js"),
};

// { events, media, nodes, segmentList, gameSync, channel, build,
// setupComparison, audioAvailable }. `win`, `fetch` and `load` (the modules
// above) are injectable for tests.
export async function loadCatalog({
  win = window,
  fetch = globalThis.fetch,
  load = modules,
} = {}) {
  let events, media, nodes, data, build, gameSync, setupComparison, channel,
    audioAvailable = true;
  if (win.desktopMusic || win.browserMusic) {
    ({
      events,
      media,
      objects: nodes,
      segments: data,
      gameSync,
      channel,
      setupComparison,
      audioAvailable,
      build,
    } = win.browserMusic ?? await (await load.desktopCatalog()).desktopCatalog());
  } else {
    const get = async (name) => {
      const r = await fetch("/data/" + name);
      if (!r.ok) throw Error(CATALOG_UNAVAILABLE);
      return r.json();
    };
    const manifest = await get("catalog.json");
    build = manifest.build;
    channel = manifest.channel;
    [events, media, nodes, data] = await Promise.all(
      [
        manifest.events,
        manifest.media,
        manifest.objects,
        manifest.segments,
      ].map(get),
    );
    // A catalog of .wem files is decoded here, from byte ranges of them.
    if (manifest.recordings === "wem") (await load.wemSource()).useWemRecordings(media);
    // Catalogs exported before game sync support simply have no controls.
    if (manifest.gameSync) gameSync = await get(manifest.gameSync);
  }
  return { events, media, nodes, segmentList: data, gameSync, channel, build, setupComparison, audioAvailable };
}
