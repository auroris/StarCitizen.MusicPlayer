import type { ArchiveEntry } from "../types/catalog.d.ts";
import type { DirectoryEntry } from "./p4k-entry.ts";
import type { EntryMap } from "./central-directory.ts";
import type { ReadAt, ReadAsync } from "./gathered-reads.ts";
import type { Prefetch } from "./rounds.ts";

type Unpack = (bytes: Buffer, entry: ArchiveEntry) => Buffer;
interface ArchiveSource {
  files: EntryMap;
  size: number;
  readAt: ReadAt;
  readAsync?: ReadAsync;
  unpack: Unpack;
  build?: string | null;
  counted?: (prefetch: Prefetch) => Prefetch;
}

import { ZSTD_MAGIC, zstdFramesEnd } from "./zstd-frames.ts";
import { prefetchReads } from "./gathered-reads.ts";
import { nameTest } from "./name-test.ts";

// The key the game's archive encrypts its encrypted entries with (AES-128
// in CBC mode, a zero IV, no padding), as hex: Node's crypto decrypts with
// it in archive.ts, browser/aes.ts in the web worker.
export const ENTRY_KEY = "5e7a2002302eeb1a3bb617c30fde1e47";

export const MAX_BYTES = 512 * 1024 * 1024;

// The names the index has any use for: the audio project's files, every
// soundbank and recording, and whatever else says it is music. As a string,
// and as `musicPath.bytes`, the same test of a name's bytes (name-test.ts).
export const musicPath = nameTest({
  within: ["wwise", "music", "gameaudio", ".ogg", "soundbank", "jukebox", "soundtrack"],
  ending: [".bnk", ".wem"],
});

// Recordings are files named by their number, hundreds of thousands of them,
// of which an index asks for the music's couple of thousand. A reader of the
// archive's directory keeps them by that number, and makes none of them until
// it is asked for (central-directory.ts `numbered`).
export const RECORDINGS = { numbered: ".wem" };

export function unpackEntry(bytes: Buffer, entry: ArchiveEntry, decrypt: (bytes: Buffer) => Buffer, decompress: (bytes: Buffer, size: number) => Buffer) {
  if (!Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > MAX_BYTES || bytes.length > MAX_BYTES)
    throw Error("Unsupported archive entry size");
  if (entry.encrypted) bytes = decrypt(bytes);
  if (entry.method === 100) {
    // Encrypted frames can have alignment padding after the compressed data.
    if (entry.encrypted && bytes.length >= 4 && bytes.readUInt32LE() === ZSTD_MAGIC)
      bytes = bytes.subarray(0, zstdFramesEnd(bytes));
    bytes = decompress(bytes, entry.size);
  } else if (entry.method !== 0)
    throw Error("Unsupported archive compression " + entry.method);
  if (bytes.length < entry.size) throw Error("Incomplete archive entry");
  if (entry.start === undefined) return bytes.subarray(0, entry.size);
  if (
    entry.length === undefined || !Number.isSafeInteger(entry.start) ||
    !Number.isSafeInteger(entry.length) ||
    entry.start < 0 ||
    entry.length < 0 ||
    entry.start + entry.length > entry.size
  )
    throw Error("Invalid archive slice bounds");
  return bytes.subarray(entry.start, entry.start + entry.length);
}

// An entry's data follows its local header: 30 bytes, then a name and an
// extra field whose lengths only that header gives. Every recording in the
// published indexes starts on a 4096-byte boundary, which the archive can
// only reach by padding that extra field, so the data may be a block and more
// past the header. This much room is allowed for it; data further off costs
// a second read (readEntry, peekEntry), never a wrong one.
const LOCAL_HEADER = 30;
export const HEADER_ROOM = 4096 + 1024;

// How many bytes are read at an entry's local header when `ahead` are wanted
// beyond it: no more than a read may be, nor than the archive has.
const firstRead = (header: number, ahead: number, archiveSize: number) =>
  Math.min(LOCAL_HEADER + Math.max(0, ahead), MAX_BYTES, archiveSize - header);

// Where an entry's data is, { offset, packed, size, method, encrypted }, with
// the read that found it kept: `ahead` more bytes are read along with the
// local header, so whoever wants the bytes that follow it (all of a small
// entry, the head of a recording) has them from the one read. The result's
// `readAt(offset, length)` reads the archive, from those bytes where they
// hold what is asked for. A read costs far more than the bytes it carries
// (in a browser each one is a round trip to another process), so the fewer
// the better.
export function locateEntry(entry: DirectoryEntry, archiveSize: number, readAt: ReadAt, ahead = 0) {
  const { header, packed, size, method, encrypted } = entry;
  if (header > archiveSize - LOCAL_HEADER || packed > MAX_BYTES || size > MAX_BYTES)
    throw Error("Invalid archive entry bounds");
  const local = readAt(header, firstRead(header, ahead, archiveSize));
  const signature = local.readUInt32LE();
  if (signature !== 0x04034b50 && signature !== 0x14034b50) throw Error("Invalid local archive header");
  const offset = header + LOCAL_HEADER + local.readUInt16LE(26) + local.readUInt16LE(28);
  if (offset > archiveSize - packed) throw Error("Invalid archive data bounds");
  return {
    descriptor: { offset, packed, size, method, encrypted },
    // Whole bytes inside what was read come from it; anything else is the
    // archive's to answer, a range it would refuse included.
    readAt: (start: number, length: number) =>
      Number.isSafeInteger(start) && Number.isSafeInteger(length) &&
      start >= header && length >= 0 && start + length <= header + local.length
        ? local.subarray(start - header, start - header + length)
        : readAt(start, length),
  };
}

export const recordingDescriptor = (entry: DirectoryEntry, archiveSize: number, readAt: ReadAt) =>
  locateEntry(entry, archiveSize, readAt).descriptor;

// All of an entry, unpacked (`unpack(bytes, entry)`), in one read when its
// data starts within HEADER_ROOM of its local header and two otherwise. An
// entry too large to be worth reading twice, should the first read fall
// short, always takes two.
const READ_TOGETHER = 64 * 1024 * 1024;
const together = (entry: DirectoryEntry) => (entry.packed <= READ_TOGETHER ? HEADER_ROOM + entry.packed : 0);
export function readEntry(entry: DirectoryEntry, archiveSize: number, readAt: ReadAt, unpack: Unpack) {
  const { descriptor, readAt: near } = locateEntry(entry, archiveSize, readAt, together(entry));
  return unpack(near(descriptor.offset, descriptor.packed), descriptor);
}

// The first reads of `whole` entries read whole (readEntry) and of the heads
// of `heads` (peekEntry), planned from where the directory puts them, made
// now, several at once, by `readAsync` (offset, length → a promise of the
// bytes), those that lie together in the archive as one (gathered-reads.ts):
// a promise of a readAt that answers from them. What could not be read so is
// read when asked for, and fails then if it fails.
const spansOf = (whole: DirectoryEntry[], heads: DirectoryEntry[], archiveSize: number) => [
  ...whole.map((entry) => [entry.header, entry.header + firstRead(entry.header, together(entry), archiveSize)]),
  ...heads.map((entry) => [entry.header, entry.header + firstRead(entry.header, HEADER_ROOM + RECORDING_HEAD, archiveSize)]),
];
export const prefetchEntries = (whole: DirectoryEntry[], archiveSize: number, readAt: ReadAt, readAsync: ReadAsync, heads: DirectoryEntry[] = []) =>
  prefetchReads(spansOf(whole, heads, archiveSize), readAt, readAsync);

// An archive's entries as the index's steps read them (catalog.ts): `files`
// (its entries by name, as central-directory.ts answers), read through
// `readAt` (offset, length → bytes) and unpacked by `unpack`. With
// `readAsync`, each round's reads (rounds.ts) are made ahead by `prefetch`,
// and then answered from what was read until the function it answers with
// is called; `counted` wraps `prefetch`, for a profile.
export function indexableArchive({ files, size, readAt, readAsync, unpack, build = null, counted = (prefetch) => prefetch }: ArchiveSource) {
  let ahead: ReadAt | undefined;
  const reader = () => ahead ?? readAt,
    entriesOf = (names: string[]) => names.map((name) => files.get(name)).filter((entry) => entry !== undefined);
  return {
    build,
    files,
    descriptor: (name: string) => recordingDescriptor(files.get(name)!, size, reader()),
    read: (name: string) => readEntry(files.get(name)!, size, reader(), unpack),
    // An entry to read in part: { descriptor, recording() } (peekEntry).
    peek: (name: string) => peekEntry(files.get(name)!, size, reader(), unpack),
    ...(readAsync && {
      prefetch: counted(async ({ whole = [], heads = [] }) => {
        const mine = (ahead = await prefetchEntries(entriesOf(whole), size, readAt, readAsync, entriesOf(heads)));
        return () => {
          if (ahead === mine) ahead = undefined;
        };
      }),
    }),
  };
}

// How much of a recording is read along with its local header: its headers
// and, for most of the music, its first audio packet, which the seek table
// and codebooks before it put a few tens of kilobytes in. One read then says
// what the recording is (extractor/recordings.ts).
export const RECORDING_HEAD = 64 * 1024;

// The errors that reading the archive itself threw, as peekEntry's readers
// pass them on: the archive's failure (it was cut short, or changed while it
// was read), not the fault of the entry being read from it.
const unread = new WeakSet<object>();
export const archiveUnread = (error: unknown) => typeof error === "object" && error !== null && unread.has(error);

// An entry to read in part: where it is (`descriptor`), and `recording()`, a
// reader of its bytes ({ size, read }, see recordingReader) with its first
// RECORDING_HEAD bytes already read. recording() fails as recordingReader
// does, for an entry that cannot be read that way.
export function peekEntry(entry: DirectoryEntry, archiveSize: number, readAt: ReadAt, unpack: Unpack) {
  const { descriptor, readAt: near } = locateEntry(entry, archiveSize, readAt, HEADER_ROOM + RECORDING_HEAD);
  const reading = (start: number, length: number) => {
    try {
      return near(start, length);
    } catch (error) {
      if (typeof error === "object" && error !== null) unread.add(error);
      throw error;
    }
  };
  return { descriptor, recording: () => recordingReader(descriptor, archiveSize, reading, unpack) };
}

// A recording in the game's archive, to read: { size, read(start, length) },
// the same as one on a web server (src/audio/http-recording.ts) to whatever
// reads it (src/audio/vgmstream.ts). An entry the archive stores as it is is
// read in place, only the bytes asked for; any other is unpacked whole
// (`unpack(bytes, entry)`) on first use. `readAt(offset, length)` reads the
// archive.
export function recordingReader(entry: ArchiveEntry, archiveSize: number, readAt: ReadAt, unpack: Unpack) {
  const { offset, packed, size } = entry;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(packed) || packed <= 0 ||
      packed > MAX_BYTES || offset > archiveSize - packed)
    throw Error("Invalid archive offset");
  const within = (start: number, length: number, limit: number) => {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || start < 0 || length < 0 || start + length > limit)
      throw Error("Invalid recording range");
  };
  if (entry.method !== 0 || entry.encrypted) {
    let bytes: Buffer | undefined;
    const whole = () => (bytes ??= unpack(readAt(offset, packed), entry));
    return {
      get size() {
        return whole().length;
      },
      read(start: number, length: number) {
        within(start, length, whole().length);
        return whole().subarray(start, start + length);
      },
    };
  }
  if (!Number.isSafeInteger(size) || size < 0 || size > packed) throw Error("Incomplete archive entry");
  const base = offset + (entry.start ?? 0),
    length = entry.start === undefined ? size : entry.length;
  if (length === undefined) throw Error("Invalid recording range");
  within(entry.start ?? 0, length, size);
  return {
    size: length,
    read(start: number, count: number) {
      within(start, count, length);
      return readAt(base + start, count);
    },
  };
}

export interface IndexableArchive {
  build: string | null;
  files: EntryMap;
  descriptor(name: string): ArchiveEntry;
  read(name: string): Buffer;
  peek?: (name: string) => ReturnType<typeof peekEntry>;
  prefetch?: Prefetch;
}
export type RecordingReader = ReturnType<typeof recordingReader>;
