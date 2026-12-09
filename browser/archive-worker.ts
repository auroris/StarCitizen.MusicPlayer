import { Buffer } from "./buffer.ts";
import { aesCbcDecryptor } from "./aes.ts";
import type { ZstdModule } from "../node_modules/@bokuweb/zstd-wasm/dist/web/wasm-module.js";
import zstdFactory from "../node_modules/@bokuweb/zstd-wasm/dist/web/zstd.js";
import { vgmstream, type DecoderRuntime } from "../src/audio/vgmstream.ts";
import { fetched, lazy } from "../extractor/lazy.ts";
import { archiveSession } from "./archive-session.ts";
import { ENTRY_KEY } from "../extractor/archive-entry.ts";

// The worker around browser/archive-session.ts: the file is read with
// FileReaderSync and entries decrypted
// (browser/aes.ts), decompressed and decoded in WebAssembly. Decoding is vgmstream.ts's, on the
// runtime the build put in front of this script. The decompressor and the
// decoder are asked for when an archive is opened and load once; a failed
// load is tried again by the next request, as in src/workers/wem-worker.ts.
const key = Buffer.from(ENTRY_KEY, "hex");
// Made on the first encrypted entry: most of what is read is not encrypted.
declare function createVgmRuntime(module: WebAssembly.Module): DecoderRuntime;
let decrypt: ReturnType<typeof aesCbcDecryptor> | undefined;
const reader = new FileReaderSync();
const decoder = lazy(async () => {
  const module = await WebAssembly.compileStreaming(
    fetched(fetch("./vgmstream-cli.wasm"), "The audio decoder is missing from this site."));
  return vgmstream(() => createVgmRuntime(module));
});
// The web build ships an ESM factory inside a package declared CommonJS.
const createZstd = zstdFactory as unknown as (options: { wasmBinary: ArrayBuffer }) => Promise<ZstdModule>;
const inflater = lazy(async () => {
  const response = await fetched(fetch("./zstd.wasm"), "The archive decompressor is missing from this site.");
  const zstd = await createZstd({ wasmBinary: await response.arrayBuffer() });
  return (bytes: Uint8Array, size: number) => {
    const src = zstd._malloc(bytes.length);
    const dst = zstd._malloc(Math.max(1, size));
    try {
      if (!src || !dst) throw Error("Insufficient memory to decompress archive entry");
      zstd.HEAPU8.set(bytes, src);
      const count = zstd._ZSTD_decompress(dst, size, src, bytes.length);
      if (count !== size) throw Error("Invalid Zstandard archive entry");
      return Buffer.from(zstd.HEAPU8.subarray(dst, dst + count));
    } finally {
      zstd._free(dst);
      zstd._free(src);
    }
  };
});

const session = archiveSession({
  // A read is a round trip to the browser's own process, about as long for
  // thirty bytes as for sixty thousand, so the session asks for few.
  read: (file, offset, length) => Buffer.from(reader.readAsArrayBuffer(file.slice(offset, offset + length))),
  // For the reads of a round, made ahead of it several at once (rounds.ts).
  readAsync: async (file, offset, length) => Buffer.from(await file.slice(offset, offset + length).arrayBuffer()),
  decrypt(data) {
    decrypt ??= aesCbcDecryptor(key);
    return Buffer.from(decrypt(data).buffer);
  },
  inflater,
  decoder,
  report: (progress) => postMessage({ progress }),
});

self.onmessage = async ({ data }) => {
  try {
    const result = await session.handle(data);
    const sent = result && typeof result === "object" && "wav" in result ? result.wav : result;
    postMessage({ id: data.id, result }, sent instanceof ArrayBuffer ? [sent] : []);
  } catch (error) {
    postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) });
  }
};
