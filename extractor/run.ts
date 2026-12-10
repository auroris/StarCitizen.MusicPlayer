import { writeStaged } from "./staged-output.ts";
import { isEntryPoint } from "./entry-point.ts";
import fs from "node:fs";
import zlib from "node:zlib";
import { Archive } from "./archive.ts";
import { buildCatalogAsync, type Progress } from "./catalog.ts";
import { exportCatalog } from "./export.ts";
import { ensureDecoder } from "./decoder.ts";
import { archiveSnapshot } from "./snapshot.ts";
import { profiler, profileRows, staged } from "./profile.ts";
import { parseCliOptions, archiveFilter, progressText, skippedText } from "./cli-options.ts";

export async function runExtractor(argv?: string[], { replaceExisting = false } = {}) {
  const options = parseCliOptions(argv);
  if (options.setup) {
    await ensureDecoder();
    return;
  }
  const { folder, dest, indexOnly, snapshot, compare, keepResearch } = options;
  // SC_MUSIC_PROFILE=1 prints where the run's time went.
  const profile = process.env.SC_MUSIC_PROFILE ? profiler() : undefined;
  await writeStaged(dest, async (stage) => {
    let archive, other;
    try {
      const filter = archiveFilter(indexOnly || snapshot || !keepResearch);
      archive = new Archive(folder, filter, { profile });
      const print = (progress: Progress) => console.log(progressText(progress));
      const report = profile ? staged(profile, print) : print;
      let result;
      if (indexOnly || snapshot) {
        // A snapshot is published: its XML is read both ways, and a difference
        // fails it (discovery.ts, looker).
        const verifyXml = snapshot || process.env.SC_MUSIC_VERIFY_XML === "1"
          ? (await import("./xml-oracle.ts")).judge : null;
        result = await buildCatalogAsync(archive, { report, note: profile?.note, verifyXml });
        profile?.stage("write");
        const json = JSON.stringify(snapshot ? await archiveSnapshot(archive, result.catalog) : result.catalog);
        fs.writeFileSync(stage, snapshot && /\.gz$/i.test(dest) ? zlib.gzipSync(json) : json);
      } else {
        if (compare)
          other = new Archive(compare, filter);
        fs.mkdirSync(stage);
        result = await exportCatalog(archive, other, stage, report, keepResearch);
      }
      profile?.stage();
      for (const row of result.skipped) console.warn(skippedText(row));
    } finally {
      archive?.close();
      other?.close();
    }
  }, { replaceExisting });
  if (profile) {
    const report = profile.report();
    console.table(profileRows(report));
    console.log("Index profile: " + JSON.stringify(report));
  }
  console.log((snapshot ? "Snapshot ready: " : "Catalog ready: ") + dest);
}
if (isEntryPoint(import.meta.url)) runExtractor().catch((e) => {
  console.error(e.stack ?? e.message);
  process.exitCode = 1;
});
