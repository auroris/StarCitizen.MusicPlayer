import { buildCatalogAsync } from "../../extractor/catalog.js";
import { discoverSteps } from "../../extractor/discovery.js";
import { recordingSteps } from "../../extractor/recordings.js";
import { runRoundsAsync } from "../../extractor/rounds.js";

// The index's steps run as the players run them (rounds.js), for tests that
// take one of them alone. Each answers with a promise.
export const buildCatalog = (archive, options) => buildCatalogAsync(archive, options);
export const discover = (archive, artifacts) => runRoundsAsync(discoverSteps(archive, artifacts), archive);
export const indexRecordings = (archive, ids, sources, report, artifacts) =>
  runRoundsAsync(recordingSteps(archive, ids, sources, report, artifacts), archive);
