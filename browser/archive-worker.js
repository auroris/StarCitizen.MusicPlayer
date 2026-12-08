import { Buffer } from "./buffer.js";
import { aesCbcDecryptor } from "./aes.js";
import createZstd from "../node_modules/@bokuweb/zstd-wasm/dist/web/zstd.js";
import { vgmstream } from "../public/vgmstream.js";
import { fetched, lazy } from "../extractor/lazy.js";
import { archiveSession } from "./archive-session.js";

// The worker around browser/archive-session.js: the file is read with
// FileReaderSync, its directory read again and hashed by the browser in a
// helper beside this worker (hash-worker.js), and decrypted (browser/aes.js),
// decompressed and decoded in WebAssembly. Decoding is vgmstream.js's, on the
// runtime the build put in front of this script. The decompressor and the
// decoder are asked for when an archive is opened and load once; a failed
// load is tried again by the next request, as in public/wem-worker.js.
const key = Buffer.from("5e7a2002302eeb1a3bb617c30fde1e47", "hex");
// Made on the first encrypted entry: most of what is read is not encrypted.
let decrypt;
const reader = new FileReaderSync();
const decoder = lazy(async () => {
  const module = await WebAssembly.compileStreaming(
    fetched(fetch("./vgmstream-cli.wasm"), "The audio decoder is missing from this site."));
  return vgmstream(() => createVgmRuntime(module));
});
const inflater = lazy(async () => {
  const response = await fetched(fetch("./zstd.wasm"), "The archive decompressor is missing from this site.");
  const zstd = await createZstd({ wasmBinary: await response.arrayBuffer() });
  return (bytes, size) => {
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
  // For the reads of a round, made ahead of it several at once (rounds.js).
  readAsync: async (file, offset, length) => Buffer.from(await file.slice(offset, offset + length).arrayBuffer()),
  digest: (bytes) => crypto.subtle.digest("SHA-256", bytes),
  // The directory, read and hashed by the helper the page started beside
  // this worker (hash-worker.js), or here when there is none.
  hashRange(file, start, length) {
    if (!helper) {
      const bytes = reader.readAsArrayBuffer(file.slice(start, start + length));
      if (bytes.byteLength !== length) return Promise.reject(Error("Incomplete archive read"));
      return crypto.subtle.digest("SHA-256", bytes).then((hash) => ({ hash }));
    }
    const id = ++asked;
    return new Promise((resolve, reject) => {
      helper.onmessage = ({ data }) => {
        if (data.id !== id) return;
        if (data.error) reject(Error(data.error));
        else resolve(data);
      };
      helper.postMessage({ id, file, start, length });
    });
  },
  decrypt(data) {
    decrypt ??= aesCbcDecryptor(key);
    return Buffer.from(decrypt(data).buffer);
  },
  inflater,
  decoder,
  report: (progress) => postMessage({ progress }),
});

// The port to the helper, which the page sends before anything else.
let helper,
  asked = 0;

self.onmessage = async ({ data }) => {
  if (data?.helper) {
    helper = data.helper;
    return;
  }
  try {
    const result = await session.handle(data);
    const sent = result?.wav ?? result;
    postMessage({ id: data.id, result }, sent instanceof ArrayBuffer ? [sent] : []);
  } catch (error) {
    postMessage({ id: data.id, error: error.message });
  }
};
