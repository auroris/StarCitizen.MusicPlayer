// The renderer as the desktop app and the local server serve it: the files
// the renderer build writes (browser/build-renderer.ts), by the name each is
// served at, and nothing else. The packaged app ships them in RENDERER_DIR;
// run from a checkout, both hosts build them from source instead.
//
// No esbuild here: the packaged app imports this module, and ships no
// development dependency.
// Not under dist/: electron-builder writes its own output there, and leaves
// that folder out of the app it packs.
export const RENDERER_DIR = "renderer";

// What the build bundles, by served name, with its entry: the page, its
// workers and its stylesheet.
export const RENDERER_BUNDLES: Readonly<Record<string, string>> = Object.freeze({
  "app.js": "src/ui/entry.ts",
  "wem-worker.js": "src/workers/wem-worker.ts",
  "encode-worker.js": "src/workers/encode-worker.ts",
  "style.css": "src/ui/styles/index.css",
});
// The files the build copies as they are, from public/.
export const RENDERER_STATIC = Object.freeze([
  "index.html",
  "manifest.webmanifest",
  "icons/player.svg",
  "icons/player-180.png",
  "icons/player-192.png",
  "icons/player-512.png",
  "icons/made-by-the-community.png",
]);
export const RENDERER_FILES = Object.freeze([...Object.keys(RENDERER_BUNDLES), ...RENDERER_STATIC]);
