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
  const results = [];
  for (const file of banks) {
    const result = parseSoundbank(file, archive.read(file), Boolean(artifacts));
    if (artifacts) artifacts.hierarchy(result.bank, result.hierarchy);
    results.push({ file, objects: result.objects });
    report({ step: "dump", done: ++done, total: banks.size });
  }
  report({ step: "catalog" });
  const { events, objects, segments, ids } = assembleCues(bindings, results);
  standalone.sort((a, b) => a.source.localeCompare(b.source));
  events.push(...standalone);
  const { entries, media, recordings } = indexRecordings(
    archive,
    ids,
    sources,
    report,
    artifacts,
  );
  return {
    catalog: {
      build: archive.build,
      events,
      objects,
      segments,
      media,
      entries,
    },
    sourcePaths,
    recordings,
    standalone,
  };
}
