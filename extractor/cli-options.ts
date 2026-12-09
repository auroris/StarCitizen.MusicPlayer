import path from "node:path";
import { parseArgs } from "node:util";
import { musicPath } from "./archive.js";
import { isDataCore, isGameplayScript } from "./research.js";

// argv defaults to the process arguments, as parseArgs does.
export function parseCliOptions(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      setup: { type: "boolean" },
      install: { type: "string" },
      output: { type: "string" },
      compare: { type: "string" },
      "keep-research": { type: "boolean" },
      "index-only": { type: "boolean" },
      snapshot: { type: "boolean" },
    },
  });
  if (values.setup) return { setup: true };
  if (!values.install)
    throw Error("--install must specify the folder containing Data.p4k");
  const folder = path.resolve(values.install),
    indexOnly = values["index-only"];
  if (!values.output?.trim())
    throw Error("--output must specify an unused destination path");
  return {
    setup: false,
    folder,
    dest: path.resolve(values.output),
    indexOnly,
    // The index as a snapshot the players import and the web player
    // publishes (extractor/snapshot.js), gzipped when the output ends in .gz.
    snapshot: values.snapshot ?? false,
    keepResearch: values["keep-research"] ?? false,
    compare: values.compare ? path.resolve(values.compare) : undefined,
  };
}

// Research exports also read DataCore and gameplay scripts. The audio filter
// is musicPath itself, which can test a name while it is still bytes.
export const archiveFilter = (audioOnly) =>
  audioOnly ? musicPath : (p) => musicPath(p) || isDataCore(p) || isGameplayScript(p);

// The catalog step counts only while the game's other banks are read for a
// recording no file holds (catalog.js).
export const progressText = ({ step, done, total }) =>
  done === undefined
    ? "Extracting: " + step
    : (step === "dump" ? "Banks: " : step === "catalog" ? "Other banks: " : "Recordings: ") +
        done +
        "/" +
        total;

// One line per kind and reason of input the index skipped without failing.
export const skippedText = ({ kind, reason, count, first }) =>
  "Skipped " + count + (kind === "xml" ? " unreadable XML file" : " unreadable " + kind) +
  (count === 1 ? "" : "s") + " (" + reason + "), first: " + first;
