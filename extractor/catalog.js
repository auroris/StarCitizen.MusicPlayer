import { scanBank } from "./bank.js";
import { discover } from "./discovery.js";
import { parseSoundbank } from "./soundbanks.js";
import { assembleCues } from "./cue-graph.js";
import { indexRecordings } from "./recordings.js";

export function buildCatalog(archive, { artifacts, report = () => {} } = {}) {
  report({ step: "scan" });
  const sources = discover(archive, artifacts);
  const { sourcePaths, standalone, banks, bindings } = sources;
  let done = 0;
  report({ step: "dump", done, total: banks.size });
  const results = new Map();
  // What the game can change while music plays: state transition times and
  // game parameter defaults from Init.bnk, plus readable names for their IDs.
  const gameSync = {
    stateGroups: {},
    switchGroups: {},
    parameters: {},
    names: sources.names ?? {},
  };
  sources.embedded = new Map();
  for (const file of sources.bankFiles.sort()) {
    try {
      const bytes = archive.read(file);
      const onMedia = (id, start, length) =>
        sources.embedded.set(id, { file, start, length });
      if (sourcePaths.has(file)) artifacts?.source?.(file, bytes);
      if (!banks.has(file)) {
        scanBank(bytes, { onMedia });
        continue;
      }
      const result = parseSoundbank(file, bytes, Boolean(artifacts?.hierarchy), onMedia);
      artifacts?.hierarchy?.(result.bank, result.hierarchy);
      if (result.settings) Object.assign(gameSync, result.settings);
      results.set(file, { file, objects: result.objects });
    } catch (error) {
      throw Error(file + ": " + error.message, { cause: error });
    }
    report({ step: "dump", done: ++done, total: banks.size });
  }
  report({ step: "catalog" });
  const { events, objects, segments, ids } = assembleCues(
    bindings,
    [...banks].map((file) => results.get(file)),
  );
  standalone.sort((a, b) => a.source < b.source ? -1 : a.source > b.source ? 1 : 0);
  events.push(...standalone);
  const { entries, media, recordings, skipped } = indexRecordings(
    archive,
    ids,
    sources,
    report,
    artifacts,
  );
  if (!events.length && !segments.length && !Object.keys(media).length)
    throw Error(
      `No music cues found. Banks found: ${sources.bankFiles.length}. ` +
      `Banks matching music rules: ${banks.size}. External recordings: ${sources.externalRecordings}.`,
    );
  return {
    catalog: {
      build: archive.build,
      events,
      objects,
      segments,
      media,
      entries,
      gameSync,
    },
    sourcePaths,
    recordings,
    standalone,
    // What was left out without failing ({ kind, reason, count, first }).
    skipped: [...sources.skipped, ...skipped],
  };
}
