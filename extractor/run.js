import { writeStaged } from "./staged-output.js";
import fs from "node:fs";
import { Archive } from "./archive.js";
import { buildCatalog } from "./catalog.js";
import { exportCatalog } from "./export.js";
import { ensureDecoder } from "./decoder.js";
import { parseCliOptions, archiveFilter, progressText, skippedText } from "./cli-options.js";

async function main() {
  const options = parseCliOptions();
  if (options.setup) {
    await ensureDecoder();
    return;
  }
  const { folder, dest, indexOnly, compare, keepResearch } = options;
  await writeStaged(dest, async (stage) => {
    let archive, other;
    try {
      const filter = archiveFilter(indexOnly || !keepResearch);
      archive = new Archive(folder, filter);
      const report = (progress) => console.log(progressText(progress));
      let result;
      if (indexOnly) {
        result = buildCatalog(archive, { report });
        fs.writeFileSync(stage, JSON.stringify(result.catalog));
      } else {
        if (compare)
          other = new Archive(compare, filter);
        fs.mkdirSync(stage);
        result = await exportCatalog(archive, other, stage, report, keepResearch);
      }
      for (const row of result.skipped) console.warn(skippedText(row));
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
