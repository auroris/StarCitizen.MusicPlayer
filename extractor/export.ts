import type { Archive } from "./archive.ts";
import { CATALOG_VERSION } from "../src/catalog/catalog-format.ts";
import type { Progress } from "./catalog.ts";

import path from "node:path";
import { scanBank } from "./bank.ts";
import { fileDifference, bankSignatures, diffSignatures } from "./bank-diff.ts";
import { isMusicSuiteBank } from "./music-suite.ts";
import { buildCatalogAsync } from "./catalog.ts";
import { json, exportArtifacts, recordingFile } from "./artifacts.ts";
import { musicRecords } from "./datacore.ts";
import { isDataCore, isGameplayScript } from "./research.ts";
function signatures(archive: Archive, file: string) {
  return archive.files.has(file) ? bankSignatures(archive.read(file), scanBank) : new Map();
}
function gameplay(archive: Archive, out: string) {
  const hits = [];
  let gameLogic;
  for (const p of archive.files.keys()) {
    if (isDataCore(p)) {
      gameLogic = "datacore.json";
      json(out, gameLogic, musicRecords(archive.read(p)));
      continue;
    }
    if (!isGameplayScript(p)) continue;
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
// Writes a catalog a web server can serve as it is: the index as JSON and
// each recording as the game's own .wem file under audio/. The player decodes
// those in the browser, a piece at a time, from byte ranges of the files
// (src/audio/wem-source.ts), so nothing is decoded here. Answers with what the
// index skipped without failing (catalog.ts).
export async function exportCatalog(archive: Archive, other: Archive | undefined, out: string, report: (progress: Progress) => void, keepResearch = false) {
  const { catalog, recordings, sourcePaths, standalone, skipped } = await buildCatalogAsync(
    archive,
    { artifacts: exportArtifacts(out, keepResearch), report },
  );
  const { media, events, segments, objects } = catalog;
  const difference = (file: string) => fileDifference(archive.files, other?.files, file);
  const reports: Record<string, string | undefined> = {};
  if (other || keepResearch) {
    const diffs: Record<string, string> = {},
      objectDiff: Record<string, ReturnType<typeof diffSignatures>> = {};
    for (const file of sourcePaths) {
      diffs[file] = difference(file);
      if (other && isMusicSuiteBank(file))
        objectDiff[file] = diffSignatures(signatures(archive, file), signatures(other, file));
    }
    json(out, "live-diff.json", diffs);
    json(out, "bank-object-diff.json", objectDiff);
    reports.assetDiff = "live-diff.json";
    reports.objectDiff = "bank-object-diff.json";
  }
  if (keepResearch) {
    report({ step: "game" });
    reports.gameLogic = gameplay(archive, out);
  }
  for (const [id, info] of recordings)
    Object.assign(media[id], {
      samples: info.samples,
      bytes: info.bytes, // of the file, so that it can be read in ranges
      encoding: info.encoding ?? "Custom Vorbis",
      channelLayout: info.channelLayout,
      source: info.file,
      liveDiff: difference(info.file),
      audio: recordingFile(id),
    });
  for (const [file, data] of Object.entries({
    "nodes.json": objects,
    "cues.json": events,
    "media.json": media,
    "segments.json": segments,
    "game-sync.json": catalog.gameSync,
  }))
    json(out, file, data);
  json(out, "catalog.json", {
    version: CATALOG_VERSION,
    build: catalog.build,
    channel: path.basename(archive.folder),
    comparisonBuild: other?.build ?? null,
    events: "cues.json",
    segments: "segments.json",
    objects: "nodes.json",
    media: "media.json",
    gameSync: "game-sync.json",
    // How audio/ holds the recordings: the player reads them in pieces.
    recordings: "wem",
    ...reports,
    standalone,
    counts: {
      namedEvents: events.length - standalone.length,
      segments: segments.length,
      media: recordings.size,
      standalone: standalone.length,
    },
  });
  return { skipped };
}
