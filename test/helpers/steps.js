import { buildCatalogAsync } from "../../extractor/catalog.ts";
import { discoverSteps } from "../../extractor/discovery.ts";
import { recordingSteps } from "../../extractor/recordings.ts";
import { runRoundsAsync } from "../../extractor/rounds.ts";

// The index's steps run as the players run them (rounds.js), for tests that
// take one of them alone. Each answers with a promise.
export const buildCatalog = (archive, options) => buildCatalogAsync(archive, options);
export const discover = (archive, artifacts) => runRoundsAsync(discoverSteps(archive, artifacts), archive);
export const indexRecordings = (archive, ids, sources, report, artifacts) =>
  runRoundsAsync(recordingSteps(archive, ids, sources, report, artifacts), archive);
