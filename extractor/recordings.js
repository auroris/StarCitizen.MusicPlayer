import { skipLog } from "./skipped.js";
function parseWem(b) {
  if (
    b.toString("ascii", 0, 4) !== "RIFF" ||
    b.toString("ascii", 8, 12) !== "WAVE"
  )
    throw Error("Unsupported recording header");
  let formatTag,
    sampleRate,
    channels,
    samples,
    blockAlign,
    bitsPerSample = 16,
    channelLayout = 0,
    firstPacket,
    data,
    loopingInfo = null;
  for (let p = 12; p + 8 <= b.length;) {
    const tag = b.toString("ascii", p, p + 4),
      i = p + 8,
      size = b.readUInt32LE(p + 4);
    if (i + size > b.length) throw Error("Incomplete recording");
    if (tag === "fmt ") {
      formatTag = b.readUInt16LE(i);
      if (formatTag === 65535 && size === 66) {
        channels = b.readUInt16LE(i + 2);
        sampleRate = b.readUInt32LE(i + 4);
        samples = b.readUInt32LE(i + 24);
        channelLayout = b.readUInt32LE(i + 20) >>> 12;
        firstPacket = b.readUInt32LE(i + 44);
      } else if ((formatTag === 1 || formatTag === 3) && size >= 16) {
        channels = b.readUInt16LE(i + 2);
        sampleRate = b.readUInt32LE(i + 4);
        blockAlign = b.readUInt16LE(i + 12);
        bitsPerSample = b.readUInt16LE(i + 14);
      } else {
        throw Error("Unsupported Wwise recording format");
      }
    }
    if (tag === "data") data = { start: i, end: i + size };
    if (tag === "smpl" && size >= 60 && b.readUInt32LE(i + 28))
      loopingInfo = {
        start: b.readUInt32LE(i + 44),
        end: b.readUInt32LE(i + 48) + 1,
      };
    p = i + size + (size & 1);
  }
  if ((formatTag === 1 || formatTag === 3) && data && blockAlign > 0)
    samples = Math.floor((data.end - data.start) / blockAlign);
  if (!channels || !sampleRate || !samples) throw Error("Missing recording metadata");
  // Digital silence encodes as nothing but one-byte Vorbis packets, while any
  // sound needs far larger ones. Wwise projects use silent recordings as
  // timing filler, so the catalog marks them.
  let silent = false;
  if (formatTag === 65535 && data && data.start + firstPacket + 2 <= data.end) {
    silent = true;
    for (let p = data.start + firstPacket; silent && p + 2 <= data.end;) {
      const length = b.readUInt16LE(p);
      silent = length <= 2;
      p += 2 + length;
    }
  } else if ((formatTag === 1 || formatTag === 3) && data) {
    const zero = formatTag === 1 && bitsPerSample === 8 ? 0x80 : 0;
    silent = true;
    for (let p = data.start; p < data.end; p++) {
      if (b[p] !== zero) {
        silent = false;
        break;
      }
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
export const inspectWem = (b) => parseWem(b).info;
export function indexRecordings(
  archive,
  ids,
  { wem, embedded, standalone },
  report,
  artifacts,
) {
  const entries = {},
    media = {},
    recordings = new Map(),
    skipped = skipLog();
  let done = 0;
  report({ step: "desktop_media", done, total: ids.size });
  const sorted = [...ids].sort();
  const groups = new Map();
  for (const id of sorted) {
    const e = wem.has(id) ? { file: wem.get(id) } : embedded.get(id);
    if (!e) continue;
    if (!groups.has(e.file)) groups.set(e.file, []);
    groups.get(e.file).push([id, e]);
    entries["audio/" + id + ".wav"] = null;
  }
  for (const [file, group] of groups) {
    const raw = archive.read(file),
      descriptor = archive.descriptor(file);
    for (const [id, e] of group) {
      const entry =
        e.start === undefined
          ? descriptor
          : { ...descriptor, start: e.start, length: e.length };
      const bytes =
        e.start === undefined ? raw : raw.subarray(e.start, e.start + e.length);
      const audio = "audio/" + id + ".wav";
      let info, encoding;
      try {
        ({ info, encoding } = parseWem(bytes));
      } catch (error) {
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
        // Its speakers, for folding to stereo (public/downmix.js): only a
        // recording with more than two channels needs them.
        ...(info.channels > 2 && info.channelLayout && { channelLayout: info.channelLayout }),
        ...(info.silent && { silent: true }),
      };
      if (artifacts) {
        artifacts.recording(id, bytes);
        recordings.set(id, { file, encoding, bytes: bytes.length, ...info });
      }
      if (++done % 10 === 0)
        report({ step: "desktop_media", done, total: ids.size });
    }
  }
  report({ step: "desktop_media", done: ids.size, total: ids.size });
  if (groups.size && !recordings.size && !Object.keys(media).length && !standalone.length)
    throw Error("None of the indexed recordings could be read.");
  for (const q of standalone) entries[q.audio] = archive.descriptor(q.source);
  return { entries, media, recordings, skipped: skipped.rows() };
}
