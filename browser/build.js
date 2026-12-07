import { build } from "esbuild";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { ensureDecoder } from "../extractor/decoder.js";
import path from "node:path";

const out = "dist/web";
await mkdir(out + "/encoder", { recursive: true });
await cp("public", out, { recursive: true });
const html = await readFile("public/index.html", "utf8");
await writeFile(out + "/index.html", html.replace('src="/app.js"', 'src="/browser-start.js"'));
await cp("browser/start.js", out + "/browser-start.js");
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
const encoder = "node_modules/@ffmpeg/core/dist/umd/ffmpeg-core";
await cp(encoder + ".js", out + "/encoder/ffmpeg-core.js");
// Store compressed bytes explicitly so the encoder fits Cloudflare's per-asset limit.
await writeFile(out + "/encoder/ffmpeg-core.wasm.gz", gzipSync(await readFile(encoder + ".wasm")));
