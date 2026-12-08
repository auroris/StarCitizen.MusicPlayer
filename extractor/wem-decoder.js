import vm from "node:vm";
import { decoderFile } from "./decoder.js";
import { vgmstream } from "../public/vgmstream.js";

// The decoder (public/vgmstream.js) on the installed vgmstream, for Node.
export async function loadWemDecoder(folder) {
  const decoderScript = new vm.Script(
    (await decoderFile(folder, "vgmstream-cli.js")).toString("utf8"),
  );
  const decoderModule = await WebAssembly.compile(
    await decoderFile(folder, "vgmstream-cli.wasm"),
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
