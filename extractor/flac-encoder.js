import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
let ffmpeg;
async function encoder() {
  if (!ffmpeg) {
    const script = createRequire(import.meta.url).resolve("@ffmpeg/core");
    ffmpeg = {
      script: new vm.Script(fs.readFileSync(script, "utf8")),
      module: await WebAssembly.compile(
        fs.readFileSync(path.join(path.dirname(script), "ffmpeg-core.wasm")),
      ),
    };
  }
  const runtime = vm.createContext({
    self: { location: { href: "file:///ffmpeg-core.js" } },
    performance,
    TextDecoder,
    TextEncoder,
    console,
    setTimeout,
    clearTimeout,
  });
  ffmpeg.script.runInContext(runtime);
  return runtime.createFFmpegCore({
    instantiateWasm(imports, ready) {
      const instance = new WebAssembly.Instance(ffmpeg.module, imports);
      ready(instance, ffmpeg.module);
      return instance.exports;
    },
  });
}
// A worker processes one export at a time. Lease the idle runtime so even
// overlapping callers never share a virtual filesystem.
let idle;
export async function encodeFlac(wav) {
  const lease = idle;
  idle = undefined;
  const core = lease?.core ?? (await encoder());
  let complete = false;
  core.FS.writeFile("source.wav", wav);
  try {
    core.exec(
      "-loglevel",
      "error",
      "-i",
      "source.wav",
      "-compression_level",
      "1",
      "out.flac",
    );
    if (core.ret !== 0) throw Error("FLAC encoding failed");
    const result = core.FS.readFile("out.flac");
    complete = true;
    return result;
  } finally {
    core.FS.unlink("source.wav");
    if (core.FS.analyzePath("out.flac").exists) core.FS.unlink("out.flac");
    const uses = (lease?.uses ?? 0) + 1;
    if (complete && uses < 8) {
      core.reset();
      idle = { core, uses };
    }
  }
}
