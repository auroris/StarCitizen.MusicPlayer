import { Buffer } from "buffer";
import { cbc } from "@noble/ciphers/aes.js";
import createZstd from "../node_modules/@bokuweb/zstd-wasm/dist/web/zstd.js";
import { locateDirectory } from "../extractor/zip64-directory.cjs";
import { parseCentralDirectory } from "../extractor/central-directory.js";
import { MAX_BYTES, musicPath, recordingDescriptor, recordingReader, unpackEntry } from "../extractor/archive-entry.js";
import { vgmstream } from "../public/vgmstream.js";
import { buildCatalog } from "../extractor/catalog.js";
import { fetched, lazy } from "../extractor/lazy.js";

const key = Buffer.from("5e7a2002302eeb1a3bb617c30fde1e47", "hex");
const reader = new FileReaderSync();
let archive, entries, zstd;
// The archive file is this worker's source of bytes; decoding them is
// vgmstream.js's, on the runtime the build put in front of this script.
// Both WebAssembly modules load on first use; a failed load is tried again by
// the next request, as in public/wem-worker.js.
const loaded = lazy(async () => {
  const module = await WebAssembly.compileStreaming(
    fetched(fetch("./vgmstream-cli.wasm"), "The audio decoder is missing from this site."));
  return vgmstream(() => createVgmRuntime(module));
});
const decompressor = lazy(async () => {
  const response = await fetched(fetch("./zstd.wasm"), "The archive decompressor is missing from this site.");
  return createZstd({ wasmBinary: await response.arrayBuffer() });
});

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
  const unpack = (bytes, entry) => unpackEntry(bytes, entry,
    data => Buffer.from(cbc(key, new Uint8Array(16), { disablePadding: true }).decrypt(data)), decompress);
  function recording(entry) {
    return unpack(readAt(entry.offset, entry.packed), entry);
  }
  // Part by part: a piece costs a read of its own bytes, not the recording's.
  const partly = entry => recordingReader(entry, file.size, readAt, unpack);
  const descriptor = name => recordingDescriptor(files.get(name), file.size, readAt);
  zstd = await decompressor();
  archive = { build: null, files, descriptor, recording, partly, read: name => recording(descriptor(name)) };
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
  // "piece" ({ path, from, frames }) answers { wav, piece } with those frames
  // of the recording, or { wav } with all of it when it cannot be cut; "read"
  // answers with all of it.
  const path = method === "piece" ? value?.path : value;
  if (!["read", "piece"].includes(method) || !Object.hasOwn(entries, path)) throw Error("Unknown recording");
  const entry = entries[path];
  const { wav, piece } = await (await loaded()).decode([entry.offset, entry.start].join("|"), archive.partly(entry),
    method === "piece" ? value : null, path.endsWith(".ogg"));
  return method === "piece" ? { wav: wav.buffer, piece } : wav.buffer;
}

self.onmessage = async ({ data }) => {
  try {
    const result = await handle(data);
    const sent = result?.wav ?? result;
    postMessage({ id: data.id, result }, sent instanceof ArrayBuffer ? [sent] : []);
  } catch (error) {
    postMessage({ id: data.id, error: error.message });
  }
};
