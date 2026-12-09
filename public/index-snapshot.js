import { buildLibrary } from "./library.js";

// The index layouts that still load (desktop/install.cjs installKey numbers
// them). One made before 8 has no effect lists, so its music plays without
// the game's insert effects. One made before 9 names its archive by the hash
// of its directory, so no archive opened now is ever its own: it loads as a
// saved version, and is never mounted; so is one made before 10, which names
// it by the hash of its tail.
export const LAYOUTS = [5, 6, 7, 8, 9, 10];

// An archive is known by its size and what its end records say: the count of
// its files and the length of its directory (zip64-directory.cjs readTail),
// wherever it is opened. Copies of one build share them, though the launcher
// may have rewritten files that are not music in one of them; an index made
// from one is checked against another by the music it finds there
// (extractor/music-fingerprint.js), in the background. The build beside them
// is the game build's id, which the desktop app reads from the install's
// build_manifest.id and the web player, handed only Data.p4k, learns from a
// published index of the same archive or does without. Before layout 10 an
// archive was its size and the SHA-256 of its tail (`hash`), which such
// indexes still carry.
const fields = (a) => (a.hash !== undefined ? [a.size, a.hash] : [a.size, a.files, a.directorySize]);

// Install keys include the local folder. Only the other fields identify the index.
export function archiveIdentity(key) {
  const [layout, , build, ...rest] = JSON.parse(key);
  return identityFrom(layout, build, rest);
}

export function identityKey(archive) {
  return JSON.stringify([archive.layout, archive.build, ...fields(archive)]);
}

function identityFrom(layout, build, [size, a, b]) {
  if (!natural(size)) return null;
  if (typeof a === "string" && b === undefined) return { layout, build, size, hash: a };
  return natural(a) && natural(b) ? { layout, build, size, files: a, directorySize: b } : null;
}

// The identity an id was made from (identityKey), or null for anything else.
export function identityOf(id) {
  try {
    const [layout, build, ...rest] = JSON.parse(id);
    return identityFrom(layout, build, rest);
  } catch {
    return null;
  }
}

// Whether two identities are of one archive.
export const sameArchive = (a, b) => {
  const x = fields(a), y = fields(b);
  return x.length === y.length && x.every((value, i) => value === y[i]);
};

// A few characters that tell apart archives no build names.
export const archiveTag = (archive) => archive.hash?.slice(0, 8) ?? (archive.size / 2 ** 30).toFixed(1) + " GB";

export function snapshot(source, catalog) {
  return { format: "sc-music-index", version: 1, archive: archiveIdentity(source.key),
    channel: source.channel, catalog };
}

const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const natural = (value) => Number.isSafeInteger(value) && value >= 0;

export function snapshotCues({ catalog }) {
  return buildLibrary(catalog.events, new Map(catalog.segments.map(s => [s.id, s])),
    catalog.objects, catalog.media, catalog.gameSync?.names);
}

// Building the library is the costly part of a snapshot, and one read, saved
// or compared is asked for it several times (validation, its summary, every
// comparison). One build per catalog object: for snapshots that are no longer
// edited, by callers that only read the cues. snapshotCues stays a fresh
// build for a catalog still being put together.
const cuesOf = new WeakMap();
export function storedSnapshotCues(data) {
  let cues = cuesOf.get(data.catalog);
  if (!cues) {
    cues = snapshotCues(data);
    cuesOf.set(data.catalog, cues);
  }
  return cues;
}

export async function encodeSnapshot(data) {
  const json = new Blob([JSON.stringify(data)]);
  const compressed = json.stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(compressed, { headers: { "Content-Type": "application/gzip" } }).blob();
}

export async function readSnapshot(file) {
  const [first, second] = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  let stream = file.stream();
  if (first === 0x1f && second === 0x8b) stream = stream.pipeThrough(new DecompressionStream("gzip"));
  let bytes = 0;
  const limited = stream.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > 128 * 1024 * 1024) throw Error("Music index exceeds 128 MiB.");
      controller.enqueue(chunk);
    },
  }));
  return parseSnapshot(await new Response(limited).text());
}

export function parseSnapshot(text) {
  const data = JSON.parse(text);
  const { archive, catalog } = data ?? {};
  if (data?.format !== "sc-music-index" || data.version !== 1 || !LAYOUTS.includes(archive?.layout) ||
      !natural(archive.size) || !identityOf(identityKey(archive)) ||
      (archive.layout >= 10 ? archive.hash !== undefined : !/^[a-f0-9]{64}$/.test(archive.hash)) ||
      ![archive.directory, archive.music].every((hash) => hash === undefined || /^[a-f0-9]{64}$/.test(hash)) ||
      !(archive.build === null || typeof archive.build === "string" || natural(archive.build)) ||
      typeof data.channel !== "string" || !object(catalog) ||
      !(catalog.build === null || typeof catalog.build === "string") ||
      !Array.isArray(catalog.events) || !Array.isArray(catalog.segments) ||
      ![catalog.objects, catalog.media, catalog.entries, catalog.gameSync].every(object))
    throw Error("Invalid or unsupported music index.");
  for (const entry of Object.values(catalog.entries)) {
    if (!object(entry) || ![entry.offset, entry.size, entry.packed, entry.method].every(natural) ||
        entry.offset + entry.packed > archive.size || typeof entry.encrypted !== "boolean" ||
        ((entry.start !== undefined || entry.length !== undefined) &&
          !(natural(entry.start) && natural(entry.length) && entry.start + entry.length <= entry.size)))
      throw Error("Invalid recording offsets in music index.");
  }
  const safeAudio = path => typeof path === "string" &&
    (/^audio\/[\w.-]+\.(wav|flac)$/i.test(path) ||
      (path.startsWith("sources/mods/JukeboxMusic/") && path.endsWith(".ogg") &&
       path.split("/").every(part => part && part !== "." && part !== ".." && !/[\\%?#:\x00-\x1f]/.test(part))));
  for (const rec of [...Object.values(catalog.media), ...catalog.events.filter(e => e.audio)]) {
    if (!rec || !safeAudio(rec.audio) || !Object.hasOwn(catalog.entries, rec.audio))
      throw Error("Music index is missing a recording entry.");
  }
  for (const rec of Object.values(catalog.media))
    if (rec.channels !== undefined && (!Number.isInteger(rec.channels) || rec.channels < 1 || rec.channels > 64))
      throw Error("Invalid recording channel count.");
  for (const segment of catalog.segments)
    for (const track of segment.tracks ?? [])
      for (const clip of track.clips ?? [])
        if (clip.audio && (!safeAudio(clip.audio) || !Object.hasOwn(catalog.entries, clip.audio)))
          throw Error("Invalid clip recording in music index.");
  storedSnapshotCues(data);
  return data;
}

export function libraryDiff(cues, segments, media, older) {
  const oldCues = new Set(storedSnapshotCues(older).map(q => q.id));
  const changes = new Map();
  for (const cue of cues) {
    const recordings = new Set();
    function check(id) {
      if (media[id] && !media[id].silent && !Object.hasOwn(older.catalog.media, id))
        recordings.add(String(id));
    }
    for (const id of cue.choices) {
      if (id.startsWith("part:")) check(id.slice(5));
      else for (const track of segments.get(id)?.tracks ?? [])
        for (const clip of track.clips) check(clip.sourceID);
    }
    if (!oldCues.has(cue.id) || recordings.size)
      changes.set(cue.id, { newCue: !oldCues.has(cue.id), recordings: [...recordings] });
  }
  return changes;
}
