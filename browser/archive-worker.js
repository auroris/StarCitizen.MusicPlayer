import { Buffer } from "buffer";
import { cbc } from "@noble/ciphers/aes.js";
import createZstd from "../node_modules/@bokuweb/zstd-wasm/dist/web/zstd.js";
import { locateDirectory } from "../extractor/zip64-directory.cjs";
import { parseCentralDirectory } from "../extractor/central-directory.js";
import { MAX_BYTES, musicPath, recordingDescriptor, unpackEntry } from "../extractor/archive-entry.js";
import { buildCatalog } from "../extractor/catalog.js";

const key = Buffer.from("5e7a2002302eeb1a3bb617c30fde1e47", "hex");
const reader = new FileReaderSync();
let archive, entries, zstd, decoder;

function decompress(bytes, size) {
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
}

async function open(file) {
  function readAt(offset, length) {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 ||
        length < 0 || length > MAX_BYTES || offset > file.size - length)
      throw Error("Invalid archive range");
    const bytes = reader.readAsArrayBuffer(file.slice(offset, offset + length));
    if (bytes.byteLength !== length) throw Error("Incomplete archive read");
    return Buffer.from(bytes);
  }
  const { start, length } = locateDirectory(file.size, readAt);
  const directory = readAt(start, length);
  const digest = await crypto.subtle.digest("SHA-256", directory);
  const files = parseCentralDirectory(directory, musicPath);
  function recording(entry) {
    return unpackEntry(readAt(entry.offset, entry.packed), entry,
      data => Buffer.from(cbc(key, new Uint8Array(16), { disablePadding: true }).decrypt(data)), decompress);
  }
  const descriptor = name => recordingDescriptor(files.get(name), file.size, readAt);
  zstd ??= await createZstd({ wasmBinary: await (await fetch("/zstd.wasm")).arrayBuffer() });
  archive = { build: null, files, descriptor, recording, read: name => recording(descriptor(name)) };
  return { layout: 7, build: null, size: file.size, hash: Buffer.from(digest).toString("hex") };
}

async function handle({ method, value }) {
  if (method === "open") return open(value);
  if (method === "index") {
    const { catalog } = buildCatalog(archive, { report: progress => postMessage({ progress }) });
    entries = catalog.entries;
    return catalog;
  }
  if (method === "mount") { entries = value; return; }
  if (method !== "read" || !Object.hasOwn(entries, value)) throw Error("Unknown recording");
  const raw = archive.recording(entries[value]);
  if (value.endsWith(".ogg")) return Uint8Array.from(raw).buffer;
  decoder ??= WebAssembly.compileStreaming(fetch("/vgmstream-cli.wasm"));
  const module = await decoder;
  const { FS, callMain } = createVgmRuntime(module);
  FS.writeFile("source.wem", raw);
  if (callMain(["-i", "-o", "decoded.wav", "source.wem"])) throw Error("Could not decode recording");
  return FS.readFile("decoded.wav").buffer;
}

self.onmessage = async ({ data }) => {
  try {
    const result = await handle(data);
    postMessage({ id: data.id, result }, result instanceof ArrayBuffer ? [result] : []);
  } catch (error) {
    postMessage({ id: data.id, error: error.message });
  }
};
