// The audio decoder for a site that serves an exported catalog: the files
// public/wem-worker.js loads from /decoder/.
//
//   node browser/bundle-decoder.js <site folder>     e.g. public
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { browserRuntime, decoderFile, ensureDecoder } from "../extractor/decoder.js";

export async function bundleDecoder(out) {
  const decoder = await ensureDecoder();
  await mkdir(path.join(out, "decoder"), { recursive: true });
  await writeFile(path.join(out, "decoder", "vgmstream-runtime.js"), await browserRuntime(decoder));
  await writeFile(path.join(out, "decoder", "vgmstream-cli.wasm"), await decoderFile(decoder, "vgmstream-cli.wasm"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw Error("Usage: node browser/bundle-decoder.js <site folder>");
  await bundleDecoder(process.argv[2]);
  console.log("Audio decoder written to " + path.join(process.argv[2], "decoder"));
}
