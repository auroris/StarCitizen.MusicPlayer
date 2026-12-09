import { CATALOG_VERSION, INDEX_LAYOUT } from "../src/catalog/catalog-format.ts";
import { parseBuildManifest } from "./build-manifest.ts";
import { musicFingerprint } from "./music-fingerprint.ts";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// An archive's index as the players pass it around, and as the web player
// publishes it from snapshots/ (src/catalog/index-snapshot.ts reads and checks
// one): the catalog, with what identifies the archive it was made from. That
// is the archive's size, file count and directory length, beside the index
// layout and the game build's id, as the desktop app files an install
// (desktop/install.ts). A web player handed a copy of the same build finds
// the snapshot by them and opens with it instead of indexing, and checks it
// afterwards against `music`, the fingerprint of the music where the catalog
// says it is (music-fingerprint.ts).
import type { Archive } from "./archive.ts";
import type { Catalog, Snapshot } from "../types/catalog.d.ts";

export async function archiveSnapshot(archive: Archive, catalog: Catalog): Promise<Snapshot> {
  let buildId = null;
  try {
    buildId = parseBuildManifest(fs.readFileSync(path.join(archive.folder, "build_manifest.id"), "utf8")).buildId;
  } catch (error) {
    // The archive still identifies the build.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  return {
    format: "sc-music-index",
    version: CATALOG_VERSION,
    archive: {
      layout: INDEX_LAYOUT, build: buildId ?? null, size: archive.size,
      files: archive.directory.files, directorySize: archive.directory.length,
      music: await musicFingerprint(catalog.entries, (offset: number, length: number) => archive.readAt(offset, length),
        (bytes: Uint8Array) => crypto.createHash("sha256").update(bytes).digest()),
    },
    channel: path.basename(archive.folder).toUpperCase(),
    catalog,
  };
}
