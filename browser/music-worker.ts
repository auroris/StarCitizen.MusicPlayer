import type { Catalog } from "../types/catalog.d.ts";

import { musicFingerprint } from "../extractor/music-fingerprint.ts";

// The music's fingerprint, made in the background (browser/music-check.ts):
// reads where an index says the recordings are in the picked file, on a
// thread of its own, so that neither the page nor the archive worker waits
// for it. Started for one fingerprint and let go after it.
//
//   { file, entries }  → { fingerprint } (hex), or { error }
const reader = new FileReaderSync();
self.onmessage = async ({ data: { file, entries } }: MessageEvent<{ file: File; entries: Catalog["entries"] }>) => {
  try {
    const read = (offset: number, length: number) => new Uint8Array(reader.readAsArrayBuffer(file.slice(offset, offset + length)));
    const fingerprint = await musicFingerprint(entries, read, (bytes) => crypto.subtle.digest("SHA-256", bytes));
    postMessage({ fingerprint });
  } catch (error) {
    postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
