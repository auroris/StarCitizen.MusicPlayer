import { readTail } from "../extractor/zip64-directory.cjs";
import { INDEX_LAYOUT } from "../extractor/index-layout.cjs";
import { parseCentralDirectory } from "../extractor/central-directory.js";
import {
  MAX_BYTES, RECORDINGS, gatherEntries, musicPath, peekEntry, prefetchEntries, readEntry, recordingDescriptor, recordingReader,
  unpackEntry,
} from "../extractor/archive-entry.js";
import { buildCatalogAsync } from "../extractor/catalog.js";
import { profiler, staged } from "../extractor/profile.js";

// What the archive worker does with the file it is handed, apart from being a
// worker. How bytes are read, hashed, decrypted, decompressed and decoded is
// passed in, so the same steps run under Node in tests:
//
//   read(file, offset, length)   those bytes of the file, at once
//   readAsync(file, offset, length)  optional: a promise of them, for reads
//                                made ahead of a round, several at once
//   digest(bytes)                a promise of their SHA-256
//   decrypt(bytes)               an encrypted entry's bytes, decrypted
//   inflater()                   a promise of (bytes, size) => decompressed
//   decoder()                    a promise of the audio decoder (vgmstream.js)
//   report(progress)             an index's progress, for the page
//
// handle({ method, value }) answers the page's calls:
//
//   open     the file → what identifies it, { layout, build, size, hash }:
//            its size and the SHA-256 of its tail, one read of 64 KB
//            (zip64-directory.cjs readTail). Enough to know which index is
//            its own; nothing else is read.
//   bounds   → where the open archive's directory lies, { start, length },
//            for the page to have it hashed elsewhere and an index checked
//   mount    an index's `entries`, made here from this archive before → none
//   adopt    `entries` made elsewhere from the same archive → whether they
//            hold here, and are mounted
//   index    → the catalog, built now; its entries are mounted
//   read     a recording's path → all of it, decoded
//   piece    { path, from, frames } → { wav, piece }, or { wav } with all of
//            it when it cannot be cut
//   profile  → where the time went (extractor/profile.js)
//
// The directory is parsed and the decompressor loaded only for `index`: a
// mounted index holds where every recording is, and the music is stored as
// it is.
export function archiveSession({ read, readAsync, digest, decrypt, inflater, decoder, report = () => {} }) {
  const profile = profiler();
  const counted = {
    decrypt: profile.count("decrypt", decrypt),
    inflate: profile.count("inflate", (bytes, size) => inflate(bytes, size)),
  };
  let file, readAt, readingAsync, bounds, archive, entries, inflate;
  const unpack = (bytes, entry) => unpackEntry(bytes, entry, counted.decrypt, counted.inflate);

  async function open(value) {
    // Nothing of an archive opened before outlasts this, whether or not the
    // new one opens: one that does not leaves no archive open.
    file = readAt = readingAsync = bounds = archive = entries = undefined;
    const fits = (offset, length) => {
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 ||
          length < 0 || length > MAX_BYTES || offset > value.size - length)
        throw Error("Invalid archive range");
    };
    const reading = profile.count("read", (offset, length) => {
      fits(offset, length);
      const bytes = read(value, offset, length);
      if (bytes.length !== length) throw Error("Incomplete archive read");
      return bytes;
    });
    const readsAsync = readAsync && profile.count("read", async (offset, length) => {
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
      const { tail, start, length } = readTail(value.size, reading);
      fits(start, length);
      profile.stage("hash");
      const hash = Buffer.from(await digest(tail)).toString("hex");
      [file, readAt, readingAsync, bounds] = [value, reading, readsAsync, { start, length }];
      return { layout: INDEX_LAYOUT, build: null, size: value.size, hash };
    } finally {
      profile.stage();
    }
  }

  // The archive as catalog.js reads it.
  function indexable() {
    if (archive) return archive;
    profile.stage("parse");
    // The entries hold on to the directory's bytes from here on: recordings
    // are made from them as they are asked for.
    const files = parseCentralDirectory(readAt(bounds.start, bounds.length), musicPath, RECORDINGS);
    profile.stage();
    let gathered;
    const entriesOf = (names) => names.map((name) => files.get(name)).filter(Boolean);
    return (archive = {
      build: null,
      files,
      descriptor: (name) => recordingDescriptor(files.get(name), file.size, gathered ?? readAt),
      read: (name) => readEntry(files.get(name), file.size, gathered ?? readAt, unpack),
      peek: (name) => peekEntry(files.get(name), file.size, gathered ?? readAt, unpack),
      // A round of reads (rounds.js): entries that lie together are read
      // together (gatherEntries), now with `readAsync`, until the function
      // this answers with is called.
      gather({ whole = [], heads = [] }) {
        const mine = (gathered = gatherEntries(entriesOf(whole), file.size, readAt, entriesOf(heads)));
        return () => {
          if (gathered === mine) gathered = undefined;
        };
      },
      ...(readingAsync && {
        // Counted as a whole, so a stage says how long its reads made ahead
        // kept it waiting, apart from what it did with the bytes.
        prefetch: profile.count("prefetch", async ({ whole = [], heads = [] }) => {
          const mine = (gathered = await prefetchEntries(entriesOf(whole), file.size, readAt, readingAsync, entriesOf(heads)));
          return () => {
            if (gathered === mine) gathered = undefined;
          };
        }),
      }),
    });
  }

  // Whether recordings are where `map` says. It was made from another copy of
  // this archive, so a sample of them, spread over the file, must begin as a
  // recording does: the indexer let none in that did not (recordings.js), so
  // an index that holds here is never turned away. A packed one cannot be
  // told without unpacking it, and a standalone track was never looked into;
  // both are taken on trust.
  function plausible(map) {
    const stored = Object.entries(map)
      .filter(([path, entry]) => path.startsWith("audio/") && entry && entry.method === 0 && !entry.encrypted)
      .sort(([, a], [, b]) => a.offset - b.offset);
    const step = Math.max(1, Math.floor(stored.length / 16));
    try {
      for (let i = 0; i < stored.length; i += step) {
        const entry = stored[i][1],
          head = readAt(entry.offset + (entry.start ?? 0), 12);
        // Read as the indexer reads a chunk's name: as ASCII.
        const tag = (at) => String.fromCharCode(...head.subarray(at, at + 4).map((byte) => byte & 127));
        if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return false;
      }
    } catch {
      return false;
    }
    return true;
  }

  function mount(map) {
    entries = map;
  }

  async function handle({ method, value }) {
    if (method === "open") return open(value);
    if (method === "profile") return profile.report();
    if (!file) throw Error("No archive is open");
    if (method === "bounds") return { ...bounds };
    if (method === "index") {
      const mine = file;
      inflate = await inflater();
      if (file !== mine) throw Error("No archive is open");
      // Each round's reads made at once where the host can (rounds.js).
      const { catalog } = await buildCatalogAsync(indexable(), { report: staged(profile, report), note: profile.note });
      profile.stage();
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
    const entry = entries[path];
    if (entry.method === 100) inflate = await inflater();
    const { wav, piece } = await (await decoder()).decode([entry.offset, entry.start].join("|"),
      recordingReader(entry, file.size, readAt, unpack), method === "piece" ? value : null, path.endsWith(".ogg"));
    return method === "piece" ? { wav: wav.buffer, piece } : wav.buffer;
  }

  return { handle };
}
