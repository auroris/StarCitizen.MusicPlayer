import path from "node:path";
import { crc32 } from "node:zlib";
import { scanBank } from "./bank.js";
import { buildCatalog } from "./catalog.js";
import { json, exportArtifacts } from "./artifacts.js";
import { musicRecords } from "./datacore.js";
import { convertRecordings } from "./convert-recordings.js";
function signatures(archive, file) {
  const result = new Map();
  if (archive.files.has(file))
    scanBank(archive.read(file), {
      onObject: (type, data) =>
        result.set(String(data.readUInt32LE()), type + "/" + crc32(data)),
    });
  return result;
}
function gameplay(archive, out) {
  const hits = [];
  let gameLogic;
  for (const p of archive.files.keys()) {
    if (/game2\.dcb$/i.test(p)) {
      gameLogic = "datacore.json";
      json(out, gameLogic, musicRecords(archive.read(p)));
      continue;
    }
    if (
      !/\.(xml|lua|soc)$/i.test(p) ||
      p.includes("/GameAudio/") ||
      !/\/subsumption\/|\/mission|\/music|\/scripts\//i.test(p)
    )
      continue;
    const data = archive.read(p).toString("latin1"),
      strings = new Set();
    for (const match of data.matchAll(/[ -~]{5,}/g))
      if (
        /MUS_|Play_Music|MusicLogic|MusicState|MusicTrigger|MusicMood/i.test(
          match[0],
        )
      )
        strings.add(match[0].slice(0, 1500));
    if (strings.size) hits.push({ source: p, strings: [...strings] });
  }
  json(out, "gameplay-references.json", hits);
  return gameLogic;
}
export async function exportCatalog(archive, other, out, report) {
  const { catalog, recordings, sourcePaths, standalone } = buildCatalog(
    archive,
    { artifacts: exportArtifacts(out), report },
  );
  const { media, events, segments, objects } = catalog;
  function difference(file) {
    if (!other) return "uncompared";
    const a = archive.files.get(file),
      b = other.files.get(file);
    return !b
      ? "added"
      : a.crc === b.crc && a.size === b.size
        ? "unchanged"
        : "changed";
  }
  const diffs = {},
    objectDiff = {};
  for (const file of sourcePaths) {
    diffs[file] = difference(file);
    if (other && /\/(?:MUS_|MXGS_|ENVP_Music|ENVA_Music).*\.bnk$/i.test(file)) {
      const a = signatures(archive, file),
        b = signatures(other, file);
      objectDiff[file] = {
        added: [...a.keys()].filter((id) => !b.has(id)).sort(),
        removed: [...b.keys()].filter((id) => !a.has(id)).sort(),
        changed: [...a.keys()]
          .filter((id) => b.has(id) && a.get(id) !== b.get(id))
          .sort(),
      };
    }
  }
  json(out, "live-diff.json", diffs);
  json(out, "bank-object-diff.json", objectDiff);
  report({ step: "game" });
  const gameLogic = gameplay(archive, out);
  report({ step: "finish_audio" });
  await convertRecordings(out, recordings, media, difference, report);
  for (const [file, data] of Object.entries({
    "nodes.json": objects,
    "cues.json": events,
    "media.json": media,
    "segments.json": segments,
    "game-sync.json": catalog.gameSync,
  }))
    json(out, file, data);
  json(out, "catalog.json", {
    build: catalog.build,
    channel: path.basename(archive.folder),
    comparisonBuild: other?.build ?? null,
    events: "cues.json",
    segments: "segments.json",
    objects: "nodes.json",
    media: "media.json",
    gameSync: "game-sync.json",
    gameLogic,
    assetDiff: "live-diff.json",
    objectDiff: "bank-object-diff.json",
    standalone,
    counts: {
      namedEvents: events.length - standalone.length,
      segments: segments.length,
      media: recordings.size,
      standalone: standalone.length,
    },
  });
}
