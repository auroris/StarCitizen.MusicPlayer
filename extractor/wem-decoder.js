import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { DECODER_SHA256 } from "./decoder.js";
import { vgmstream } from "../public/vgmstream.js";

function verified(folder, name) {
  const bytes = fs.readFileSync(path.join(folder, name));
  if (createHash("sha256").update(bytes).digest("hex") !== DECODER_SHA256[name])
    throw Error("Audio decoder checksum mismatch: " + name);
  return bytes;
}

// The decoder (public/vgmstream.js) on the installed vgmstream, for Node.
export async function loadWemDecoder(folder) {
  const decoderScript = new vm.Script(
    verified(folder, "vgmstream-cli.js").toString("utf8"),
  );
  const decoderModule = await WebAssembly.compile(
    verified(folder, "vgmstream-cli.wasm"),
  );
  // Reuse the compiled code; each recording gets a runtime of its own, with a
  // fresh WASM heap and virtual filesystem.
  function createRuntime() {
    const context = vm.createContext({
      TextDecoder,
      TextEncoder,
      performance,
      console,
      crypto: globalThis.crypto,
    });
    context.Module = {
      noInitialRun: true,
      print: () => {},
      printErr: () => {},
      instantiateWasm(imports, ready) {
        const instance = new WebAssembly.Instance(decoderModule, imports);
        ready(instance, decoderModule);
        return instance.exports;
      },
    };
    decoderScript.runInContext(context);
    return context;
  }
  return vgmstream(createRuntime);
}
