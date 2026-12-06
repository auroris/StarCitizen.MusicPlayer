import { writeStaged } from "./staged-output.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Archive, musicPath } from "./archive.js";
import { buildCatalog } from "./catalog.js";
import { exportCatalog } from "./export.js";
import { ensureDecoder } from "./decoder.js";

async function main() {
  const { values } = parseArgs({
    options: {
      setup: { type: "boolean" },
      install: { type: "string" },
      output: { type: "string" },
      compare: { type: "string" },
      "index-only": { type: "boolean" },
    },
  });
  if (values.setup) {
    await ensureDecoder();
    return;
  }
  if (!values.install)
    throw Error("--install must specify the folder containing Data.p4k");
  const folder = path.resolve(values.install),
    indexOnly = values["index-only"];
  const dest = path.resolve(
    values.output ??
      path.join(
        fileURLToPath(new URL("../../Music/", import.meta.url)),
        path.basename(folder),
      ),
  );
  await writeStaged(dest, async (stage) => {
    let archive, other;
    try {
      const filter = (p) =>
        musicPath(p) ||
        (!indexOnly &&
          (/game2\.dcb$/i.test(p) ||
            (/\.(xml|lua|soc)$/i.test(p) &&
              /\/subsumption\/|\/mission|\/scripts\//i.test(p))));
      archive = new Archive(folder, filter);
      const report = ({ step, done, total }) =>
        console.log(
          done === undefined
            ? "Extracting: " + step
            : (step === "dump" ? "Banks: " : "Recordings: ") +
                done +
                "/" +
                total,
        );
      if (indexOnly) {
        const { catalog } = buildCatalog(archive, { report });
        fs.writeFileSync(stage, JSON.stringify(catalog));
      } else {
        if (values.compare)
          other = new Archive(path.resolve(values.compare), filter);
        fs.mkdirSync(stage);
        await exportCatalog(archive, other, stage, report);
      }
    } finally {
      archive?.close();
      other?.close();
    }
  });
  console.log("Catalog ready: " + dest);
}
main().catch((e) => {
  console.error(e.stack ?? e.message);
  process.exitCode = 1;
});
