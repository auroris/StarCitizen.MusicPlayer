import { scanBank } from "./bank.js";
import { discoverSteps } from "./discovery.js";
import { parseSoundbank } from "./soundbanks.js";
import { assembleCues } from "./cue-graph.js";
import { recordingSteps } from "./recordings.js";
import { runRounds, runRoundsAsync } from "./rounds.js";

// `report(progress)` hears of each step; `note(name, value)` of what a run
// did that its result does not say (extractor/profile.js prints both).
// `verifyXml`, a reader of whole XML trees to judge by (xml-oracle.js), has
// every XML file the index parses read by it too, and fails the index where
// the XML kernel differs (discovery.js, looker).
//
// buildCatalog reads as it goes; buildCatalogAsync has each round of reads
// made before the round's work, several reads at once where the archive can
// (`prefetch`, rounds.js). The two build the same catalog and fail the same
// way: they run the same steps.
export const buildCatalog = (archive, options) => runRounds(catalogSteps(archive, options), archive);
export const buildCatalogAsync = (archive, options) => runRoundsAsync(catalogSteps(archive, options), archive);

function* catalogSteps(archive, { artifacts, report = () => {}, note = () => {}, verifyXml = null } = {}) {
  report({ step: "scan" });
  const sources = yield* discoverSteps(archive, artifacts, { verifyXml });
  const { sourcePaths, standalone, banks, bindings, wem } = sources;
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
  // The recordings banks hold, by id. Of the banks that hold one, the last in
  // path order names it, whatever order the banks are read in.
  const embedded = (sources.embedded = new Map());
  function readBank(file, use) {
    try {
      use(archive.read(file), (id, start, length) => {
        const held = embedded.get(id);
        if (!held || file >= held.file) embedded.set(id, { file, start, length });
      });
    } catch (error) {
      throw Error(file + ": " + error.message, { cause: error });
    }
  }
  // The recordings music objects play, and those of them a bank may hold
  // (bank-blocks.js source()).
  const played = new Set(),
    banked = new Set();
  const onSource = (id, mayBeBanked) => {
    played.add(id);
    if (mayBeBanked) banked.add(id);
  };
  const others = [],
    ordered = sources.bankFiles.sort();
  yield { whole: ordered.filter((file) => banks.has(file)) };
  for (const file of ordered) {
    if (!banks.has(file)) {
      others.push(file);
      continue;
    }
    readBank(file, (bytes, onMedia) => {
      if (sourcePaths.has(file)) artifacts?.source?.(file, bytes);
      const result = parseSoundbank(file, bytes, Boolean(artifacts?.hierarchy), onMedia, onSource);
      artifacts?.hierarchy?.(result.bank, result.hierarchy);
      if (result.settings) Object.assign(gameSync, result.settings);
      results.set(file, { file, objects: result.objects });
    });
    report({ step: "dump", done: ++done, total: banks.size });
  }
  report({ step: "catalog" });
  const { events, objects, segments, ids } = assembleCues(
    bindings,
    [...banks].map((file) => results.get(file)),
  );
  // A music object's recording is a .wem file of its own, or sits in a bank:
  // one of the music banks just read, or any other bank of the game. Those
  // others are most of the game's banks and matter for nothing else, so they
  // are read only when a recording is still to be found in one: no .wem file
  // has its id, and its source is neither a plug-in nor streamed. A source
  // that says nothing either way (a clip naming no source of its track) is
  // looked for too. So a streamed recording whose .wem file is missing is no
  // longer looked for in the other banks, where a copy would once have been
  // used: its source says it has none there. The `otherBanks` note tells a
  // profile which recordings sent the index through them.
  const sought = [...ids].filter((id) => !wem.has(id) && (!played.has(id) || banked.has(id)));
  if (sought.length) {
    yield { whole: others };
    // Still this step, which now counts: progress never steps back to an
    // earlier one.
    let read = 0;
    for (const file of others) {
      readBank(file, (bytes, onMedia) => scanBank(bytes, { onMedia }));
      if (++read % 50 === 0) report({ step: "catalog", done: read, total: others.length });
    }
    report({ step: "catalog", done: others.length, total: others.length });
  }
  note("otherBanks", {
    banks: others.length,
    read: sought.length ? others.length : 0,
    // The first few recordings that sent the index through every bank.
    soughtFor: sought.slice(0, 8),
  });
  standalone.sort((a, b) => a.source < b.source ? -1 : a.source > b.source ? 1 : 0);
  events.push(...standalone);
  const { entries, media, recordings, skipped } = yield* recordingSteps(
    archive,
    ids,
    sources,
    report,
    artifacts,
  );
  note("index", {
    xmlRead: sources.xmlRead,
    xmlParsed: sources.xmlParsed,
    xmlMs: Object.fromEntries(Object.entries(sources.xmlMs).map(([part, ms]) => [part, Math.round(ms)])),
    banks: sources.bankFiles.length,
    musicBanks: banks.size,
    recordings: Object.keys(media).length,
    externalRecordings: sources.externalRecordings,
  });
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
