import { writeSongPages } from "./song-pages.js";
import { build } from "esbuild";
import { cp, mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { bundleEncoder } from "./bundle-encoder.js";
import { browserRuntime, decoderFile, ensureDecoder } from "../extractor/decoder.js";
import { readSnapshot } from "../public/index-snapshot.js";
import { versionSummary } from "../public/version-store.js";
import path from "node:path";

const out = "dist/web";
await cp("public", out, { recursive: true,
  filter: source => !["data", "encoder", "decoder"].includes(path.relative("public", source)) });
const html = await readFile("public/index.html", "utf8");
const playerHtml = html.replace("<html ", "<html data-static-build ").replace('src="/app.js"', 'src="/browser-start.js"');
await writeFile(out + "/index.html", playerHtml);
await cp("browser/start.js", out + "/browser-start.js");
await cp("browser/versions.js", out + "/browser-versions.js");
const decoder = await ensureDecoder();
await writeFile(out + "/vgmstream-cli.wasm", await decoderFile(decoder, "vgmstream-cli.wasm"));
const runtime = await browserRuntime(decoder);
await build({ entryPoints: ["browser/archive-worker.js"], outfile: out + "/archive-worker.js",
  bundle: true, format: "iife", inject: ["browser/buffer.js"], alias: { "node:path": "path-browserify" },
  banner: { js: runtime } });
await cp("node_modules/@bokuweb/zstd-wasm/dist/web/zstd.wasm", out + "/zstd.wasm");
await bundleEncoder(out);

let latest;
const registered = new Map();
const assets = new Set();
await mkdir(out + "/snapshots", { recursive: true });
for (const name of (await readdir("snapshots")).sort()) {
  if (!/\.json(?:\.gz)?$/i.test(name)) continue;
  const bytes = await readFile(path.join("snapshots", name));
  const snapshot = await readSnapshot(new Blob([bytes]));
  const info = versionSummary(snapshot);
  if (registered.has(info.id)) continue;
  if (!latest || info.build.localeCompare(latest.build, "en", { numeric: true }) > 0)
    latest = { build: info.build, snapshot };
  assets.add(name);
  registered.set(info.id, { ...info, url: "/snapshots/" + encodeURIComponent(name) });
  await writeFile(path.join(out, "snapshots", name), bytes);
}
for (const entry of await readdir(out + "/snapshots", { withFileTypes: true })) {
  if (entry.isFile() && /\.json(?:\.gz)?$/i.test(entry.name) && !assets.has(entry.name))
    await unlink(path.join(out, "snapshots", entry.name));
}
await writeFile(out + "/snapshot-list.json", JSON.stringify([...registered.values()]));
await writeSongPages(out, playerHtml, latest?.snapshot.catalog, "https://scmusic.auroris.net");
