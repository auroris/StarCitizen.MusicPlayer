import type { ArchiveRequest } from "./archive-client.ts";
import type { Catalog, ArchiveEntry } from "../types/catalog.d.ts";
import type { IndexProgress } from "../types/hosts.d.ts";
import type { ReadAt, ReadAsync } from "../extractor/gathered-reads.ts";
import type { vgmstream } from "../src/audio/vgmstream.ts";

type Inflate = (bytes: Buffer, size: number) => Buffer;
interface SessionOptions {
  read(file: File, offset: number, length: number): Buffer;
  readAsync?(file: File, offset: number, length: number): Promise<Buffer>;
  decrypt(bytes: Buffer): Buffer;
  inflater(): Promise<Inflate>;
  decoder(): Promise<ReturnType<typeof vgmstream>>;
  report?: (progress: IndexProgress) => void;
}

import { readTail } from "../extractor/zip64-directory.ts";
import { INDEX_LAYOUT } from "../src/catalog/catalog-format.ts";
import { parseCentralDirectory } from "../extractor/central-directory.ts";
import {
  MAX_BYTES, RECORDINGS, indexableArchive, musicPath, recordingReader, unpackEntry,
} from "../extractor/archive-entry.ts";
import { buildCatalogAsync } from "../extractor/catalog.ts";
import { profiler, staged } from "../extractor/profile.ts";

// What the archive worker does with the file it is handed, apart from being a
// worker. How bytes are read, decrypted, decompressed and decoded is
// passed in, so the same steps run under Node in tests:
//
//   read(file, offset, length)   those bytes of the file, at once
//   readAsync(file, offset, length)  optional: a promise of them, for reads
//                                made ahead of a round, several at once
//   decrypt(bytes)               an encrypted entry's bytes, decrypted
//   inflater()                   a promise of (bytes, size) => decompressed
//   decoder()                    a promise of the audio decoder (vgmstream.ts)
//   report(progress)             an index's progress, for the page
//
// handle({ method, value }) answers the page's calls:
//
//   open     the file → what identifies it, { layout, build, size, files,
//            directorySize }: its size and what its end records say, one
//            read of 64 KB (zip64-directory.ts readTail). Enough to know
//            which index may be its own; nothing else is read.
//   mount    an index's `entries`, made here from this archive before → none
//   adopt    `entries` made elsewhere from the same archive → whether they
//            hold here, and are mounted
//   index    → the catalog, built now; its entries are mounted
//   read     a recording's path → all of it, decoded
//   piece    { path, from, frames } → { wav, piece }, or { wav } with all of
//            it when it cannot be cut
//   profile  → where the time went (extractor/profile.ts)
//
// The directory is parsed and the decompressor loaded only for `index`: a
// mounted index holds where every recording is, and the music is stored as
// it is.
export function archiveSession({ read, readAsync, decrypt, inflater, decoder, report = () => {} }: SessionOptions) {
  const profile = profiler();
  const counted = {
    decrypt: profile.count("decrypt", decrypt),
    inflate: profile.count("inflate", (bytes: Buffer, size: number) => inflate!(bytes, size)),
  };
  let file: File | undefined, readAt: ReadAt | undefined, readingAsync: ReadAsync | undefined;
  let bounds: { start: number; length: number } | undefined;
  let archive: ReturnType<typeof indexableArchive> | undefined;
  let entries: Catalog["entries"] | undefined, inflate: Inflate | undefined;
  const unpack = (bytes: Buffer, entry: ArchiveEntry) => unpackEntry(bytes, entry, counted.decrypt, counted.inflate);

  async function open(value: File) {
    // Nothing of an archive opened before outlasts this, whether or not the
    // new one opens: one that does not leaves no archive open.
    file = readAt = readingAsync = bounds = archive = entries = undefined;
    const fits = (offset: number, length: number) => {
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 ||
          length < 0 || length > MAX_BYTES || offset > value.size - length)
        throw Error("Invalid archive range");
    };
    const reading = profile.count("read", (offset: number, length: number) => {
      fits(offset, length);
      const bytes = read(value, offset, length);
      if (bytes.length !== length) throw Error("Incomplete archive read");
      return bytes;
    });
    const readsAsync = readAsync && profile.count("read", async (offset: number, length: number) => {
      fits(offset, length);
      const bytes = await readAsync(value, offset, length);
      if (bytes.length !== length) throw Error("Incomplete archive read");
      return bytes;
    });
    // What an index and the first recording played will want is fetched now.
    // A failure waits for whoever asks in earnest.
    inflater().catch(() => {});
    decoder().catch(() => {});
    try {
      profile.stage("locate");
      const { start, length, files } = readTail(value.size, reading);
      fits(start, length);
      [file, readAt, readingAsync, bounds] = [value, reading, readsAsync, { start, length }];
      return { layout: INDEX_LAYOUT, build: null, size: value.size, files, directorySize: length };
    } finally {
      profile.stage();
    }
  }

  // The archive as catalog.ts reads it.
  function indexable() {
    if (archive) return archive;
    if (!file || !bounds || !readAt) throw Error("No archive is open");
    profile.stage("parse");
    // The entries hold on to the directory's bytes from here on: recordings
    // are made from them as they are asked for.
    const files = parseCentralDirectory(readAt(bounds.start, bounds.length), musicPath, RECORDINGS);
    profile.stage();
    return (archive = indexableArchive({
      files, size: file.size, readAt, readAsync: readingAsync, unpack,
      // Counted as a whole, so a stage says how long its reads made ahead
      // kept it waiting, apart from what it did with the bytes.
      counted: (prefetch) => profile.count("prefetch", prefetch),
    }));
  }

  // Whether recordings are where `map` says. It was made from another copy of
  // this archive, so a sample of them, spread over the file, must begin as a
  // recording does: the indexer let none in that did not (recordings.ts), so
  // an index that holds here is never turned away. A packed one cannot be
  // told without unpacking it, and a standalone track was never looked into;
  // both are taken on trust.
  function plausible(map: Catalog["entries"]) {
    const stored = Object.entries(map)
      .filter(([path, entry]) => path.startsWith("audio/") && entry && entry.method === 0 && !entry.encrypted)
      .sort(([, a], [, b]) => a.offset - b.offset);
    const step = Math.max(1, Math.floor(stored.length / 16));
    try {
      for (let i = 0; i < stored.length; i += step) {
        const entry = stored[i][1],
          head = readAt!(entry.offset + (entry.start ?? 0), 12);
        // Read as the indexer reads a chunk's name: as ASCII.
        const tag = (at: number) => String.fromCharCode(...head.subarray(at, at + 4).map((byte) => byte & 127));
        if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return false;
      }
    } catch {
      return false;
    }
    return true;
  }

  function mount(map: Catalog["entries"]) {
    entries = map;
  }

  async function handle({ method, value }: ArchiveRequest) {
    if (method === "open") return open(value);
    if (method === "profile") return profile.report();
    if (!file || !readAt) throw Error("No archive is open");
    if (method === "index") {
      const mine = file;
      inflate = await inflater();
      if (file !== mine) throw Error("No archive is open");
      // Each round's reads made at once where the host can (rounds.ts).
      const { catalog } = await buildCatalogAsync(indexable(), { report: staged(profile, report), note: profile.note });
      profile.stage();
      if (file !== mine) throw Error("No archive is open");
      entries = catalog.entries;
      return catalog;
    }
    if (method === "mount") return mount(value);
    if (method === "adopt") {
      profile.stage("adopt");
      const holds = plausible(value);
      profile.stage();
      if (holds) mount(value);
      return holds;
    }
    const path = method === "piece" ? value?.path : value;
    if (!["read", "piece"].includes(method) || !entries || !Object.hasOwn(entries, path))
      throw Error("Unknown recording");
    const mine = file;
    const entry = entries[path];
    if (entry.method === 100) inflate = await inflater();
    const activeDecoder = await decoder();
    if (file !== mine) throw Error("Archive changed");
    const { wav, piece } = await activeDecoder.decode(JSON.stringify(entry),
      recordingReader(entry, file.size, readAt, unpack), method === "piece" ? value : null, path.endsWith(".ogg"));
    if (file !== mine) throw Error("Archive changed");
    return method === "piece" ? { wav: wav.buffer, piece } : wav.buffer;
  }

  return { handle };
}
