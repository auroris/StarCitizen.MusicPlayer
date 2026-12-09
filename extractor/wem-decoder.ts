import vm from "node:vm";
import { decoderFile } from "./decoder.ts";
import { vgmstream, type DecoderRuntime } from "../src/audio/vgmstream.ts";

// The decoder (src/audio/vgmstream.ts) on the installed vgmstream, for Node.
export async function loadWemDecoder(folder: string) {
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
      instantiateWasm(imports: WebAssembly.Imports, ready: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) {
        const instance = new WebAssembly.Instance(decoderModule, imports);
        ready(instance, decoderModule);
        return instance.exports;
      },
    };
    decoderScript.runInContext(context);
    return context as DecoderRuntime;
  }
  return vgmstream(createRuntime);
}
