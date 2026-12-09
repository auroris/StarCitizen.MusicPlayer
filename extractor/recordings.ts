import type { IndexableArchive, RecordingReader } from "./archive-entry.ts";
import type { ArchiveEntry, Media, StandaloneTrack } from "../types/catalog.d.ts";
import type { Artifacts } from "./artifacts.ts";
import type { Progress } from "./catalog.ts";
type Source = { file: string; start?: undefined } | { file: string; start: number; length: number };
type RecordingGroup = [number, Source][];
interface Sources {
  wem: { get(id: number): string | undefined };
  embedded: Map<number, Source>;
  standalone: StandaloneTrack[];
}

import { skipLog } from "./skipped.ts";
import { archiveUnread } from "./archive-entry.ts";

// A recording is megabytes of audio behind a few dozen bytes that say what
// it is, so it is read a window at a time through { size, read(start,
// length) }: what recordingReader (archive-entry.ts) makes of an archive
// entry, and what `whole` makes of bytes already in memory. Nearly every
// recording is known from its first window.
const WINDOW = 4096;
// The windows while looking through audio for a sound: each twice the last,
// from the first to the most. A recording with sound in it shows that at
// once; a silent one has to be read to its end, and takes a few reads rather
// than one for every window.
const SCAN = 64 * 1024,
  SCAN_MOST = 1024 * 1024;
const whole = (bytes: Buffer) => ({
  size: bytes.length,
  read: (start: number, length: number) => bytes.subarray(start, start + length),
});

// Reads of `recording` by position. Each asks for bytes inside it.
function cursor(recording: RecordingReader) {
  const size = recording.size;
  let at = 0,
    bytes: Buffer = Buffer.alloc(0),
    scan = SCAN;
  // Where byte `p` is in `bytes`, with the `count` bytes from it there too.
  // `scanning` reads on in the growing windows.
  function seek(p: number, count: number, scanning = false) {
    if (!bytes || p < at || p + count > at + bytes.length) {
      bytes = recording.read(p, Math.min(size - p, Math.max(count, scanning ? scan : WINDOW)));
      at = p;
      if (scanning) scan = Math.min(scan * 2, SCAN_MOST);
    }
    return p - at;
  }
  return {
    size,
    u16(p: number, scanning?: boolean) {
      const i = seek(p, 2, scanning);
      return bytes[i] | (bytes[i + 1] << 8);
    },
    u32(p: number) {
      const i = seek(p, 4);
      return (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16)) + bytes[i + 3] * 0x1000000;
    },
    // A chunk's four-letter name, read as ASCII.
    tag(p: number) {
      const i = seek(p, 4);
      return String.fromCharCode(bytes[i] & 127, bytes[i + 1] & 127, bytes[i + 2] & 127, bytes[i + 3] & 127);
    },
    // The bytes from `p` up to `end`, or as many of them as one window holds.
    stretch(p: number, end: number) {
      const i = seek(p, 1, true);
      return bytes.subarray(i, Math.min(bytes.length, i + end - p));
    },
  };
}

function parseWem(recording: RecordingReader) {
  const b = cursor(recording),
    total = b.size;
  if (total < 12 || b.tag(0) !== "RIFF" || b.tag(8) !== "WAVE")
    throw Error("Unsupported recording header");
  let formatTag,
    sampleRate,
    channels,
    samples,
    blockAlign = 0,
    bitsPerSample = 16,
    channelLayout = 0,
    firstPacket = 0,
    data,
    loopingInfo = null;
  for (let p = 12; p + 8 <= total;) {
    const tag = b.tag(p),
      i = p + 8,
      size = b.u32(p + 4);
    if (i + size > total) throw Error("Incomplete recording");
    if (tag === "fmt ") {
      if (size < 2) throw Error("Unsupported Wwise recording format");
      formatTag = b.u16(i);
      if (formatTag === 65535 && size === 66) {
        channels = b.u16(i + 2);
        sampleRate = b.u32(i + 4);
        samples = b.u32(i + 24);
        channelLayout = b.u32(i + 20) >>> 12;
        firstPacket = b.u32(i + 44);
      } else if ((formatTag === 1 || formatTag === 3) && size >= 16) {
        channels = b.u16(i + 2);
        sampleRate = b.u32(i + 4);
        blockAlign = b.u16(i + 12);
        bitsPerSample = b.u16(i + 14);
      } else {
        throw Error("Unsupported Wwise recording format");
      }
    }
    // The audio itself is stepped over, never read.
    if (tag === "data") data = { start: i, end: i + size };
    if (tag === "smpl" && size >= 60 && b.u32(i + 28))
      loopingInfo = {
        start: b.u32(i + 44),
        end: b.u32(i + 48) + 1,
      };
    p = i + size + (size & 1);
  }
  if ((formatTag === 1 || formatTag === 3) && data && blockAlign > 0)
    samples = Math.floor((data.end - data.start) / blockAlign);
  if (!channels || !sampleRate || !samples) throw Error("Missing recording metadata");
  // Digital silence encodes as nothing but one-byte Vorbis packets, while any
  // sound needs far larger ones. Wwise projects use silent recordings as
  // timing filler, so the catalog marks them. A recording with any sound in
  // it shows that within its first packets; only a silent one is read through.
  let silent = false;
  if (formatTag === 65535 && data && data.start + firstPacket + 2 <= data.end) {
    silent = true;
    for (let p = data.start + firstPacket, first = true; silent && p + 2 <= data.end; first = false) {
      const length = b.u16(p, !first);
      silent = length <= 2;
      p += 2 + length;
    }
  } else if ((formatTag === 1 || formatTag === 3) && data) {
    const zero = formatTag === 1 && bitsPerSample === 8 ? 0x80 : 0;
    silent = true;
    for (let p = data.start; silent && p < data.end;) {
      const bytes = b.stretch(p, data.end);
      for (let k = 0; k < bytes.length; k++) {
        if (bytes[k] !== zero) {
          silent = false;
          break;
        }
      }
      p += bytes.length;
    }
  }
  return {
    encoding:
      formatTag === 65535
        ? "Custom Vorbis"
        : formatTag === 3
          ? "IEEE Float"
          : "PCM",
    info: {
      silent,
      sampleRate,
      channels,
      samples,
      channelLayout,
      loopingInfo,
      durationSeconds: samples / sampleRate,
    },
  };
}
// The header facts alone; tests read recordings through it.
export const inspectWem = (b: Buffer) => parseWem(whole(b)).info;
// Whether an entry's bytes can be read where they lie in the archive.
const inPlace = ({ method, encrypted, packed }: ArchiveEntry) => method === 0 && !encrypted && packed > 0;
// The music's recordings as the catalog holds them: a generator of rounds
// (rounds.ts), each the heads of a batch of recordings that are files of
// their own and the whole of every other file in it read.
const BATCH = 512;
export function* recordingSteps(
  archive: IndexableArchive,
  ids: Set<number>,
  { wem, embedded, standalone }: Sources,
  report: (progress: Progress) => void,
  artifacts?: Artifacts,
) {
  const entries: Record<string, ArchiveEntry> = {},
    media: Record<number, Media> = {},
    recordings = new Map<number, ReturnType<typeof parseWem>["info"] & { file: string; encoding: string; bytes: number }>(),
    skipped = skipLog();
  let done = 0;
  report({ step: "desktop_media", done, total: ids.size });
  const sorted = [...ids].sort();
  const groups = new Map<string, RecordingGroup>();
  for (const id of sorted) {
    const file = wem.get(id);
    const e: Source | undefined = file === undefined ? embedded.get(id) : { file };
    if (!e) continue;
    if (!groups.has(e.file)) groups.set(e.file, []);
    groups.get(e.file)!.push([id, e]);
  }
  // Peeked, below, when it can be: a recording in a file of its own.
  const peeks = (group: RecordingGroup) => !artifacts && archive.peek && group.length === 1 && group[0][1].start === undefined;
  const files = [...groups];
  // A round for each BATCH of files, read before that batch is looked at,
  // so that what a round holds stays the same however many recordings a
  // build has. The last round also holds the standalone tracks, whose
  // descriptors (below) read their heads.
  for (let from = 0; from < files.length || from === 0; from += BATCH) {
    const batch = files.slice(from, from + BATCH);
    yield {
      heads: [
        ...batch.filter(([, group]) => peeks(group)).map(([file]) => file),
        ...(from + BATCH >= files.length ? standalone.map((q) => q.source) : []),
      ],
      whole: batch.filter(([, group]) => !peeks(group)).map(([file]) => file),
    };
    for (const [file, group] of batch) {
      // A recording in a file of its own is known from its head, so that is
      // all an archive that can read part of an entry (`peek`) is asked for:
      // the music is gigabytes, its heads a few megabytes. Only an entry stored
      // as it is can be read in part, which every music recording so far is. A
      // packed, encrypted or empty one, a bank's embedded recordings, and
      // recordings that are to be copied out, come from the whole file. Either
      // way, an archive that cannot be read fails the index here, and a
      // recording that makes no sense is skipped below.
      const peeked = peeks(group) ? archive.peek?.(file) : null;
      const head = peeked && inPlace(peeked.descriptor) ? peeked.recording() : null;
      const raw = head ? null : archive.read(file),
        descriptor = peeked ? peeked.descriptor : archive.descriptor(file);
      for (const [id, e] of group) {
        const entry =
          e.start === undefined
            ? descriptor
            : { ...descriptor, start: e.start, length: e.length };
        const bytes = head
          ? null
          : e.start === undefined ? raw : raw!.subarray(e.start, e.start + e.length);
        const audio = "audio/" + id + ".wav";
        let info, encoding;
        try {
          ({ info, encoding } = parseWem(head ?? whole(bytes!)));
        } catch (error) {
          // An archive that cannot be read fails the index, as it does when
          // files are read whole: nothing after it would be read either.
          if (archiveUnread(error)) throw error;
          // One unreadable recording leaves its clips silent instead of
          // costing the whole library; the run reports how many and why.
          skipped.add("recording", id, error);
          delete entries[audio];
          if (++done % 10 === 0)
            report({ step: "desktop_media", done, total: ids.size });
          continue;
        }
        entries[audio] = entry;
        media[id] = {
          audio,
          channels: info.channels,
          sampleRate: info.sampleRate,
          durationSeconds: info.durationSeconds,
          loopingInfo: info.loopingInfo,
          // Its speakers, for folding to stereo (src/audio/downmix.ts): only a
          // recording with more than two channels needs them.
          ...(info.channels > 2 && info.channelLayout && { channelLayout: info.channelLayout }),
          ...(info.silent && { silent: true }),
        };
        if (artifacts) {
          artifacts.recording(id, bytes!);
          recordings.set(id, { file, encoding, bytes: bytes!.length, ...info });
        }
        if (++done % 10 === 0)
          report({ step: "desktop_media", done, total: ids.size });
      }
    }
  }
  report({ step: "desktop_media", done: ids.size, total: ids.size });
  if (groups.size && !recordings.size && !Object.keys(media).length && !standalone.length)
    throw Error("None of the indexed recordings could be read.");
  for (const q of standalone) entries[q.audio] = archive.descriptor(q.source);
  return { entries, media, recordings, skipped: skipped.rows() };
}

