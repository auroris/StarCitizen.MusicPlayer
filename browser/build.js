import { writeSongPages } from "./song-pages.js";
import { build } from "esbuild";
import { cp, mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { bundleEncoder } from "./bundle-encoder.js";
import { createHash } from "node:crypto";
import { ensureDecoder } from "../extractor/decoder.js";
import { readSnapshot } from "../public/index-snapshot.js";
import { versionSummary } from "../public/version-store.js";
import path from "node:path";

const out = "dist/web";
await cp("public", out, { recursive: true,
  filter: source => !["data", "encoder"].includes(path.relative("public", source)) });
const html = await readFile("public/index.html", "utf8");
const playerHtml = html.replace("<html ", "<html data-static-build ").replace('src="/app.js"', 'src="/browser-start.js"');
await writeFile(out + "/index.html", playerHtml);
await cp("browser/start.js", out + "/browser-start.js");
await cp("browser/versions.js", out + "/browser-versions.js");
const decoder = await ensureDecoder();
async function verified(name, hash) {
  const bytes = await readFile(path.join(decoder, name));
  if (createHash("sha256").update(bytes).digest("hex") !== hash) throw Error("Invalid decoder: " + name);
  return bytes;
}
const script = await verified("vgmstream-cli.js", "df8602805deb323d0d36e884a3c3994cd0f1626cfb6cdec3fbf0f131bcecd961");
await writeFile(out + "/vgmstream-cli.wasm", await verified("vgmstream-cli.wasm",
  "c74403fb741adf4a14f0cdf6f321100f9245d4455d78ebd80302ff904ae3d67b"));
const runtime = `function createVgmRuntime(module) {
  var Module = { noInitialRun: true, print() {}, printErr() {},
    instantiateWasm(imports, ready) {
      const instance = new WebAssembly.Instance(module, imports);
      ready(instance, module);
      return instance.exports;
    }
  };
  ${script}
  return { FS, callMain };
}`;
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
