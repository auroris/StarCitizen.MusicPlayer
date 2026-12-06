export function inspectWem(b) {
  if (
    b.toString("ascii", 0, 4) !== "RIFF" ||
    b.toString("ascii", 8, 12) !== "WAVE"
  )
    throw Error("Unsupported recording header");
  let sampleRate,
    channels,
    samples,
    channelLayout,
    loopingInfo = null;
  for (let p = 12; p + 8 <= b.length; ) {
    const tag = b.toString("ascii", p, p + 4),
      i = p + 8,
      size = b.readUInt32LE(p + 4);
    if (i + size > b.length) throw Error("Incomplete recording");
    if (tag === "fmt ") {
      if (b.readUInt16LE(i) !== 65535 || size !== 66)
        throw Error("Unsupported Wwise recording format");
      channels = b.readUInt16LE(i + 2);
      sampleRate = b.readUInt32LE(i + 4);
      samples = b.readUInt32LE(i + 24);
      channelLayout = b.readUInt32LE(i + 20) >>> 12;
    }
    if (tag === "smpl" && size >= 60 && b.readUInt32LE(i + 28))
      loopingInfo = {
        start: b.readUInt32LE(i + 44),
        end: b.readUInt32LE(i + 48) + 1,
      };
    p = i + size;
  }
  if (!sampleRate || !samples) throw Error("Missing recording metadata");
  return {
    sampleRate,
    channels,
    samples,
    channelLayout,
    loopingInfo,
    durationSeconds: samples / sampleRate,
  };
}
export function indexRecordings(
  archive,
  ids,
  { wem, embedded, standalone },
  report,
  artifacts,
) {
  const entries = {},
    media = {},
    recordings = new Map();
  let done = 0;
  report({ step: "desktop_media", done, total: ids.size });
  for (const id of [...ids].sort()) {
    const e = wem.has(id) ? { file: wem.get(id) } : embedded.get(id);
    if (e) {
      const { file, ...slice } = e,
        entry = { ...archive.descriptor(file), ...slice };
      const raw = archive.read(file),
        bytes =
          e.start === undefined
            ? raw
            : raw.subarray(e.start, e.start + e.length);
      const info = inspectWem(bytes),
        audio = "audio/" + id + ".wav";
      entries[audio] = entry;
      media[id] = {
        audio,
        channels: info.channels,
        sampleRate: info.sampleRate,
        durationSeconds: info.durationSeconds,
        loopingInfo: info.loopingInfo,
      };
      if (artifacts) {
        artifacts.recording(id, bytes);
        recordings.set(id, { file, ...info });
      }
    }
    if (++done % 10 === 0 || done === ids.size)
      report({ step: "desktop_media", done, total: ids.size });
  }
  for (const q of standalone) entries[q.audio] = archive.descriptor(q.source);
  return { entries, media, recordings };
}
