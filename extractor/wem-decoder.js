import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
export async function loadWemDecoder(folder) {
  const decoderScript = new vm.Script(
    fs.readFileSync(path.join(folder, "vgmstream-cli.js"), "utf8"),
  );
  const decoderModule = await WebAssembly.compile(
    fs.readFileSync(path.join(folder, "vgmstream-cli.wasm")),
  );
  // Reuse the compiled code. The CLI runtimes need a fresh WASM heap and
  // virtual filesystem for each recording during a full export.
  function createDecoder() {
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
  return function decode(bytes) {
    const { FS, callMain } = createDecoder();
    FS.writeFile("source.wem", bytes);
    try {
      if (callMain(["-i", "-o", "decoded.wav", "source.wem"]))
        throw Error("vgmstream could not decode the recording");
      return FS.readFile("decoded.wav");
    } finally {
      FS.unlink("source.wem");
      if (FS.analyzePath("decoded.wav").exists) FS.unlink("decoded.wav");
    }
  };
}
