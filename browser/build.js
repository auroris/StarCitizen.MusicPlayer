import { writeSongPages } from "./song-pages.ts";
import { copySiteScript } from "./site-assets.ts";
import { SITE_ORIGIN } from "./site-origin.ts";
import { randomUUID } from "node:crypto";
import { build } from "esbuild";
import { pageOptions, styleOptions } from "./build-renderer.ts";
import { cp, mkdir, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { bundleEncoder } from "./bundle-encoder.ts";
import { browserRuntime, decoderFile, ensureDecoder } from "../extractor/decoder.ts";
import { readSnapshot, PreviousSnapshotVersion } from "../src/catalog/index-snapshot.ts";
import { versionSummary } from "../src/catalog/version-store.ts";
import path from "node:path";

const out = "dist/web";
// tsconfig.json is for the type checker alone: esbuild would otherwise take
// its "strict" as a reason to add "use strict" to every bundled module.
const tsconfigRaw = {};
const buildId = randomUUID();
const assetPath = "/assets/" + buildId;
const assetDir = out + assetPath;
await rm(out, { recursive: true, force: true });
await mkdir(assetDir, { recursive: true });
for (const name of ["icons", "manifest.webmanifest", "social-preview.png"])
  await cp("public/" + name, out + "/" + name, { recursive: true });
await build({ ...styleOptions({ entry: "src/ui/styles/index.css", outfile: out + "/style.css" }), logLevel: "error" });

const html = await readFile("public/index.html", "utf8");
const playerHtml = html.replace("<html ", "<html data-static-build ")
  .replace('src="/app.js"', `src="${assetPath}/player.js"`)
  .replace('href="/style.css"', `href="/style.css?v=${buildId}"`);
await writeFile(out + "/index.html", playerHtml);
await copySiteScript("src/workers/encode-worker.ts", assetDir + "/encode-worker.js");
const decoder = await ensureDecoder();
await writeFile(assetDir + "/vgmstream-cli.wasm", await decoderFile(decoder, "vgmstream-cli.wasm"));
const runtime = await browserRuntime(decoder);
await build({ entryPoints: ["browser/archive-worker.ts"], outfile: assetDir + "/archive-worker.js",
  bundle: true, minify: true, format: "iife", inject: ["browser/buffer.ts"], alias: { "node:path": "path-browserify" }, tsconfigRaw,
  banner: { js: runtime } });
await build({ entryPoints: ["browser/music-worker.ts"], outfile: assetDir + "/music-worker.js", bundle: true, minify: true, format: "iife", tsconfigRaw });
await cp("node_modules/@bokuweb/zstd-wasm/dist/web/zstd.wasm", assetDir + "/zstd.wasm");
await bundleEncoder(assetDir);

let latest;
const registered = new Map();
await mkdir(out + "/snapshots", { recursive: true });
for (const name of (await readdir("snapshots")).sort()) {
  if (!/\.json(?:\.gz)?$/i.test(name)) continue;
  const bytes = await readFile(path.join("snapshots", name));
  let snapshot;
  try {
    snapshot = await readSnapshot(new Blob([bytes]));
  } catch (error) {
    if (!(error instanceof PreviousSnapshotVersion)) throw error;
    console.warn("Skipping v1 music index: " + name);
    continue;
  }
  const info = versionSummary(snapshot);
  if (registered.has(info.id)) continue;
  if (!latest || info.build.localeCompare(latest.build, "en", { numeric: true }) > 0)
    latest = { build: info.build, snapshot };
  registered.set(info.id, { ...info, url: "/snapshots/" + encodeURIComponent(name) });
  await writeFile(path.join(out, "snapshots", name), bytes);
}
await writeFile(out + "/snapshot-list.json", JSON.stringify([...registered.values()]));
await writeSongPages(out, playerHtml, latest?.snapshot.catalog, SITE_ORIGIN);
const routes = path.resolve(out, "song-routes.js");
// The renderer's page (build-renderer.ts), entered by the web player's own
// start, with the song routes just written bundled in.
await build(pageOptions({
  entry: "browser/start.ts", outfile: assetDir + "/player.js", external: [],
  plugins: [{
    name: "song-routes",
    setup(builder) {
      builder.onResolve({ filter: /^\/song-routes\.js$/ }, () => ({ path: routes }));
    },
  }],
}));
await unlink(routes);
await cp("browser/pages-headers", out + "/_headers");
