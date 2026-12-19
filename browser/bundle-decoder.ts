// The audio decoder for a site that serves an exported catalog: the files
// src/workers/wem-worker.ts loads from /decoder/.
//
//   node browser/bundle-decoder.ts <site folder>     e.g. public
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { browserRuntime, decoderFile, ensureDecoder } from "../extractor/decoder.ts";
import { isEntryPoint } from "../extractor/entry-point.ts";
import { cliArgs } from "../cli/help.ts";

export async function bundleDecoder(out: string) {
  const decoder = await ensureDecoder();
  await mkdir(path.join(out, "decoder"), { recursive: true });
  await writeFile(path.join(out, "decoder", "vgmstream-runtime.js"), await browserRuntime(decoder));
  await writeFile(path.join(out, "decoder", "vgmstream-cli.wasm"), await decoderFile(decoder, "vgmstream-cli.wasm"));
}

if (isEntryPoint(import.meta.url)) {
  const out = cliArgs("build:decoder", args => {
    if (args.length !== 1 || !args[0].trim() || args[0].startsWith("-"))
      throw Error("Specify one site folder for the decoder.");
    return args[0];
  });
  await bundleDecoder(out);
  console.log("Audio decoder written to " + path.join(out, "decoder"));
}
