import { writeSongPages } from "./song-pages.js";
import { copySiteScript } from "./site-assets.js";
import { SITE_ORIGIN } from "./site-origin.js";
import { randomUUID } from "node:crypto";
import { build } from "esbuild";
import { cp, mkdir, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { bundleEncoder } from "./bundle-encoder.js";
import { browserRuntime, decoderFile, ensureDecoder } from "../extractor/decoder.js";
import { readSnapshot } from "../public/index-snapshot.js";
import { versionSummary } from "../public/version-store.js";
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
for (const name of ["icons", "manifest.webmanifest", "social-preview.png", "style.css"])
  await cp("public/" + name, out + "/" + name, { recursive: true });

const html = await readFile("public/index.html", "utf8");
const playerHtml = html.replace("<html ", "<html data-static-build ")
  .replace('src="/app.js"', `src="${assetPath}/player.js"`)
  .replace('href="/style.css"', `href="/style.css?v=${buildId}"`);
await writeFile(out + "/index.html", playerHtml);
await copySiteScript("public/encode-worker.js", assetDir + "/encode-worker.js");
const decoder = await ensureDecoder();
await writeFile(assetDir + "/vgmstream-cli.wasm", await decoderFile(decoder, "vgmstream-cli.wasm"));
const runtime = await browserRuntime(decoder);
await build({ entryPoints: ["browser/archive-worker.js"], outfile: assetDir + "/archive-worker.js",
  bundle: true, minify: true, format: "iife", inject: ["browser/buffer.js"], alias: { "node:path": "path-browserify" }, tsconfigRaw,
  banner: { js: runtime } });
await build({ entryPoints: ["browser/music-worker.js"], outfile: assetDir + "/music-worker.js", bundle: true, minify: true, format: "iife", tsconfigRaw });
await cp("node_modules/@bokuweb/zstd-wasm/dist/web/zstd.wasm", assetDir + "/zstd.wasm");
await bundleEncoder(assetDir);

let latest;
const registered = new Map();
await mkdir(out + "/snapshots", { recursive: true });
for (const name of (await readdir("snapshots")).sort()) {
  if (!/\.json(?:\.gz)?$/i.test(name)) continue;
  const bytes = await readFile(path.join("snapshots", name));
  const snapshot = await readSnapshot(new Blob([bytes]));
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
await build({
  entryPoints: ["browser/start.js"], outfile: assetDir + "/player.js",
  bundle: true, format: "esm", minify: true, tsconfigRaw,
  plugins: [{
    name: "song-routes",
    setup(builder) {
      builder.onResolve({ filter: /^\/song-routes\.js$/ }, () => ({ path: routes }));
    },
  }],
});
await unlink(routes);
await cp("browser/pages-headers", out + "/_headers");
