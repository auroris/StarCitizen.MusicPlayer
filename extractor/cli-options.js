import path from "node:path";
import { parseArgs } from "node:util";
import { musicPath } from "./archive.js";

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
    keepResearch: values["keep-research"] ?? false,
    compare: values.compare ? path.resolve(values.compare) : undefined,
  };
}

// Research exports also read DataCore and gameplay scripts.
export const archiveFilter = (audioOnly) => (p) =>
  musicPath(p) ||
  (!audioOnly &&
    (/game2\.dcb$/i.test(p) ||
      (/\.(xml|lua|soc)$/i.test(p) &&
        /\/subsumption\/|\/mission|\/scripts\//i.test(p))));

export const progressText = ({ step, done, total }) =>
  done === undefined
    ? "Extracting: " + step
    : (step === "dump" ? "Banks: " : "Recordings: ") +
        done +
        "/" +
        total;
