import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

export async function bundleEncoder(out: string) {
  const source = "node_modules/@ffmpeg/core/dist/umd/ffmpeg-core";
  await mkdir(out + "/encoder", { recursive: true });
  await cp(source + ".js", out + "/encoder/ffmpeg-core.js");
  await writeFile(out + "/encoder/ffmpeg-core.wasm.gz", gzipSync(await readFile(source + ".wasm")));
}
