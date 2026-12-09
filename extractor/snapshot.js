import { INDEX_LAYOUT } from "./index-layout.cjs";
import { parseBuildManifest } from "./build-manifest.cjs";
import fs from "node:fs";
import path from "node:path";

// An archive's index as the players pass it around, and as the web player
// publishes it from snapshots/ (public/index-snapshot.js reads and checks
// one): the catalog, with what identifies the archive it was made from. That
// is the archive's size and the hash of its tail, beside the index layout and
// the game build's id, as the desktop app files an install
// (desktop/install.cjs). A web player handed the same Data.p4k finds the
// snapshot by size and hash and opens with it instead of indexing, and checks
// it afterwards against `directory`, the hash of the central directory.
export function archiveSnapshot(archive, catalog) {
  let buildId = null;
  try {
    buildId = parseBuildManifest(fs.readFileSync(path.join(archive.folder, "build_manifest.id"), "utf8")).buildId;
  } catch (error) {
    // The archive still identifies the build.
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  return {
    format: "sc-music-index",
    version: 1,
    archive: {
      layout: INDEX_LAYOUT, build: buildId ?? null, size: archive.size, hash: archive.tailHash(),
      directory: archive.directoryHash(),
    },
    channel: path.basename(archive.folder).toUpperCase(),
    catalog,
  };
}
