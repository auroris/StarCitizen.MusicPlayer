import { parentPort, workerData } from "node:worker_threads";
import { Archive, musicPath } from "../extractor/archive.js";
import { buildCatalogAsync } from "../extractor/catalog.js";
import { profiler, profileRows, staged } from "../extractor/profile.js";
// SC_MUSIC_PROFILE=1 prints where the index's time went, to the terminal the
// app was started from.
const profile = process.env.SC_MUSIC_PROFILE ? profiler() : undefined;
const archive = new Archive(workerData, musicPath, { profile });
try {
  const post = (progress) => parentPort.postMessage({ progress });
  const { catalog } = await buildCatalogAsync(archive, {
    report: profile ? staged(profile, post) : post,
    note: profile?.note,
  });
  if (profile) {
    profile.stage();
    const report = profile.report();
    console.table(profileRows(report));
    console.log("Index profile: " + JSON.stringify(report));
  }
  parentPort.postMessage({ catalog });
} finally {
  archive.close();
}
