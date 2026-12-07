import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createHash } from "node:crypto";

function verified(folder, name, digest) {
  const bytes = fs.readFileSync(path.join(folder, name));
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw Error("Audio decoder checksum mismatch: " + name);
  return bytes;
}

export async function loadWemDecoder(folder) {
  const decoderScript = new vm.Script(
    verified(folder, "vgmstream-cli.js", "df8602805deb323d0d36e884a3c3994cd0f1626cfb6cdec3fbf0f131bcecd961").toString("utf8"),
  );
  const decoderModule = await WebAssembly.compile(
    verified(folder, "vgmstream-cli.wasm", "c74403fb741adf4a14f0cdf6f321100f9245d4455d78ebd80302ff904ae3d67b"),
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
