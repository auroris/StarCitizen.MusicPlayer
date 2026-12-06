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
export async function encodeFlac(wav) {
  const core = await encoder();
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
    return core.FS.readFile("out.flac");
  } finally {
    core.FS.unlink("source.wav");
    if (core.FS.analyzePath("out.flac").exists) core.FS.unlink("out.flac");
  }
}
