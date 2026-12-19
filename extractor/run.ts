import fs from "node:fs";
import { isEntryPoint } from "./entry-point.ts";
import { buildSnapshots, SnapshotManifestError } from "./build-snapshots.ts";
import { extract } from "./extract.ts";
import { ensureDecoder } from "./decoder.ts";
import { parseCliOptions } from "./cli-options.ts";
import { cliArgs, requireFile, usageError } from "../cli/help.ts";

const cli = isEntryPoint(import.meta.url);

function commandLineOptions() {
  const options = cliArgs(process.argv[2] === "--setup" ? "extract:setup" : "extract", parseCliOptions);
  if (options.setup) return options;
  const { folder, dest, compare, indexOnly, snapshot } = options;
  if (dest && fs.existsSync(dest)) usageError("extract", "--output already exists. Choose a new path instead of " + dest);
  requireFile("extract", folder, "Data.p4k");
  if (compare && !indexOnly && !snapshot) requireFile("extract", compare, "Data.p4k");
  return options;
}

export async function runExtractor(argv?: string[], { replaceExisting = false } = {}) {
  const options = cli ? commandLineOptions() : parseCliOptions(argv);
  if (options.setup) {
    await ensureDecoder();
    return;
  }
  if (options.dest === undefined) return buildSnapshots([options.folder]);
  await extract({ ...options, replaceExisting });
}

if (cli) runExtractor().catch((e) => {
  if (e instanceof SnapshotManifestError) usageError("extract", e);
  console.error(e.stack ?? e.message);
  process.exitCode = 1;
});
