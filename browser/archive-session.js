import { locateDirectory } from "../extractor/zip64-directory.cjs";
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
//   hashRange(file, offset, length)  optional: a promise of { hash, times }:
//                                the SHA-256 of those bytes, read and
//                                hashed somewhere else (the web worker's
//                                helper) so that this thread is free
//                                meanwhile, and how long that took
//                                ({ read, digest } in ms) for the profile;
//                                or null, to have them read and hashed here
//   decrypt(bytes)               an encrypted entry's bytes, decrypted
//   inflater()                   a promise of (bytes, size) => decompressed
//   decoder()                    a promise of the audio decoder (vgmstream.js)
//   report(progress)             an index's progress, for the page
//
// handle({ method, value }) answers the page's calls:
//
//   open     the file → what identifies it, { layout, build, size, hash }.
//            Only its directory is read and hashed: enough to know which
//            index is its own. With `hashRange`, the directory is read and
//            hashed elsewhere and not here, and `index` may be called while
//            the hash is made: the page does when it knows no index it has
//            could be this archive's (archive-index.js). Without it, the
//            directory is read here, and `index` may be called while it is
//            hashed: it then parses the bytes read for the hash.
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
export function archiveSession({ read, readAsync, digest, hashRange, decrypt, inflater, decoder, report = () => {} }) {
  const profile = profiler();
  const counted = {
    decrypt: profile.count("decrypt", decrypt),
    inflate: profile.count("inflate", (bytes, size) => inflate(bytes, size)),
  };
  let file, readAt, readingAsync, bounds, directory, archive, entries, inflate;
  const unpack = (bytes, entry) => unpackEntry(bytes, entry, counted.decrypt, counted.inflate);

  async function open(value) {
    // Nothing of an archive opened before outlasts this, whether or not the
    // new one opens: one that does not leaves no archive open.
    file = readAt = readingAsync = bounds = directory = archive = entries = undefined;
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
    // What an index and the first recording played will want is fetched while
    // the directory is read. A failure waits for whoever asks in earnest.
    inflater().catch(() => {});
    decoder().catch(() => {});
    // The stage this has under way; an index started meanwhile ends it and
    // starts its own, which this then leaves alone.
    let mine;
    const stage = (name) => profile.stage((mine = name));
    try {
      stage("locate");
      const found = locateDirectory(value.size, reading);
      let hash;
      fits(found.start, found.length);
      const from = performance.now();
      const elsewhere = hashRange?.(value, found.start, found.length);
      if (elsewhere) {
        // Open from here: `index` may run while the hash is made.
        [file, readAt, readingAsync, bounds] = [value, reading, readsAsync, found];
        stage("hash");
        const answer = await elsewhere;
        hash = answer.hash;
        profile.note("hash", { ms: performance.now() - from, bytes: found.length, ...answer.times });
      } else {
        stage("directory");
        const bytes = reading(found.start, found.length);
        // Open from here too: where the browser's digest leaves this thread
        // free (Firefox), `index` parses while it runs.
        [file, readAt, readingAsync, bounds, directory] = [value, reading, readsAsync, found, bytes];
        stage("hash");
        hash = await digest(bytes);
      }
      return { layout: INDEX_LAYOUT, build: null, size: value.size, hash: Buffer.from(hash).toString("hex") };
    } catch (error) {
      if (file === value) file = readAt = readingAsync = bounds = directory = archive = entries = undefined;
      throw error;
    } finally {
      profile.end(mine);
    }
  }

  // The archive as catalog.js reads it.
  function indexable() {
    if (archive) return archive;
    profile.stage("parse");
    // The entries hold on to the directory's bytes from here on: recordings
    // are made from them as they are asked for.
    const files = parseCentralDirectory(directory ?? readAt(bounds.start, bounds.length), musicPath, RECORDINGS);
    directory = null;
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
    // An index is in hand: the directory will not be parsed.
    directory = null;
  }

  async function handle({ method, value }) {
    if (method === "open") return open(value);
    if (method === "profile") return profile.report();
    if (!file) throw Error("No archive is open");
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
