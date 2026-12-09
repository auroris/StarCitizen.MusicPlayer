import { CATALOG_VERSION } from "../src/catalog/catalog-format.ts";
import type { Catalog, GameSyncSettings } from "../types/catalog.d.ts";
import type { IndexableArchive } from "./archive-entry.ts";
import type { Artifacts } from "./artifacts.ts";
import type { BankVisitors } from "./bank-chunks.ts";
import type { BankObjects } from "./cue-graph.ts";
import type { judge } from "./xml-oracle.ts";

export interface Progress { step: string; done?: number; total?: number }
export interface CatalogOptions {
  artifacts?: Artifacts;
  report?: (progress: Progress) => void;
  note?: (name: string, value: unknown) => void;
  verifyXml?: typeof judge | null;
}

import { scanBank } from "./bank.ts";
import { discoverSteps } from "./discovery.ts";
import { parseSoundbank } from "./soundbanks.ts";
import { assembleCues } from "./cue-graph.ts";
import { recordingSteps } from "./recordings.ts";
import { runRoundsAsync } from "./rounds.ts";

// `report(progress)` hears of each step; `note(name, value)` of what a run
// did that its result does not say (extractor/profile.ts prints both).
// `verifyXml` (xml-oracle.ts judge()) has every XML file the index looks into
// read the old way too, and fails the index where the XML kernel differs
// (discovery.ts, looker).
//
// buildCatalogAsync has each round of reads made before the round's work,
// several reads at once where the archive can (`prefetch`, rounds.ts).
export const buildCatalogAsync = (archive: IndexableArchive, options?: CatalogOptions) => runRoundsAsync(catalogSteps(archive, options), archive);

function* catalogSteps(archive: IndexableArchive, { artifacts, report = () => {}, note = () => {}, verifyXml = null }: CatalogOptions = {}) {
  report({ step: "scan" });
  const sources = yield* discoverSteps(archive, artifacts, { verifyXml });
  const { sourcePaths, standalone, banks, bindings, wem } = sources;
  let done = 0;
  report({ step: "dump", done, total: banks.size });
  const results = new Map<string, BankObjects>();
  // What the game can change while music plays: state transition times and
  // game parameter defaults from Init.bnk, plus readable names for their IDs.
  const gameSync: GameSyncSettings = {
    stateGroups: {},
    switchGroups: {},
    parameters: {},
    names: sources.names ?? {},
  };
  // The recordings banks hold, by id. Of the banks that hold one, the last in
  // path order names it, whatever order the banks are read in.
  const embedded = new Map<number, { file: string; start: number; length: number }>();
  function readBank(file: string, use: (bytes: Buffer, media: NonNullable<BankVisitors["onMedia"]>) => void) {
    try {
      use(archive.read(file), (id, start, length) => {
        const held = embedded.get(id);
        if (!held || file >= held.file) embedded.set(id, { file, start, length });
      });
    } catch (error) {
      throw Error(file + ": " + (error instanceof Error ? error.message : String(error)), { cause: error });
    }
  }
  // The recordings music objects play, and those of them a bank may hold
  // (bank-blocks.ts source()).
  const played = new Set<number>(),
    banked = new Set<number>();
  const onSource = (id: number, mayBeBanked: boolean) => {
    played.add(id);
    if (mayBeBanked) banked.add(id);
  };
  const others: string[] = [],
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
    [...banks].map((file) => results.get(file)!),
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
  const { entries, media, recordings, skipped } = yield* recordingSteps(
    archive,
    ids,
    { wem, embedded, standalone },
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
  if (!events.length && !standalone.length && !segments.length && !Object.keys(media).length)
    throw Error(
      `No music cues found. Banks found: ${sources.bankFiles.length}. ` +
      `Banks matching music rules: ${banks.size}. External recordings: ${sources.externalRecordings}.`,
    );
  return {
    catalog: {
      version: CATALOG_VERSION,
      build: archive.build,
      events: [...events, ...standalone],
      objects,
      segments,
      media,
      entries,
      gameSync,
    } satisfies Catalog,
    sourcePaths,
    recordings,
    standalone,
    // What was left out without failing ({ kind, reason, count, first }).
    skipped: [...sources.skipped, ...skipped],
  };
}
