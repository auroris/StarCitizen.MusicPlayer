// The check an index opened by an archive's end records gets in the
// background: an archive is opened by its size, file count and directory
// length (layout 10), which copies of one build share, so a few seconds after
// the player starts, a worker of its own fingerprints the music where the
// index says it is (extractor/music-fingerprint.ts) and compares it with
// `music`, the fingerprint an index keeps of the archive it was made from.
// Once for each saved index in this browser, and again only when the file's
// last-modified time changes; a changed time alone never stops an index
// opening.
//
//   - An index with no `music` (one built here) is given the one found.
//   - One whose `music` is found is noted as checked.
//   - One whose `music` is not is a miss: counted on the install row with
//     both fingerprints, its saved copy removed, a published one distrusted in
//     this browser, and the person asked to open the archive again, which then
//     indexes it anew.
//
// The install row ({ folder: "browser" } in the version store) keeps
// `checked`, the last-modified time last checked, and `check`, the count of
// misses and the last one.
import type { Snapshot, Catalog } from "../types/catalog.d.ts";
import type { InstallRow, VersionStore } from "../src/catalog/version-store.ts";
export const CHECK_DELAY = 3000;
const DISTRUSTED = "sc-music-distrusted";

// Ids of published indexes found wanting here (archive-index.ts skips them).
export function distrustedIds(storage = globalThis.localStorage) {
  try {
    return new Set<string>(JSON.parse(storage?.getItem(DISTRUSTED) ?? "[]"));
  } catch {
    return new Set<string>();
  }
}

// Whether the index `id` opened for `file` is still to be checked.
export const checkDue = (row: InstallRow | undefined, id: string, file: File) => row?.id !== id || row.checked !== file.lastModified;

// Checks the index `data` (whose id is `id`, opened from `source`) of `file`
// against the music it finds there; fingerprint(file, entries) is a promise of
// it. Answers { result: "kept" | "checked" | "miss", ms, row }, `row` being
// the install row as now stored.
export async function checkMusic({ fingerprint, file, data, id, source, db, row, storage = globalThis.localStorage }: {
  fingerprint(file: File, entries: Catalog["entries"]): Promise<string>; file: File; data: Snapshot; id: string; source: string;
  db: VersionStore; row?: InstallRow; storage?: Storage;
}): Promise<{ result: "checked" | "kept" | "miss"; ms: number; row: InstallRow }> {
  const from = performance.now();
  const found = await fingerprint(file, data.catalog.entries);
  const ms = Math.round(performance.now() - from);
  const expected = data.archive.music;
  if (expected === found || expected === undefined) {
    const next = { ...row, folder: "browser", id, checked: file.lastModified };
    if (expected === undefined) await db.save({ ...data, archive: { ...data.archive, music: found } }, next);
    else await db.install(next);
    return { result: expected === undefined ? "kept" : "checked", ms, row: next };
  }
  const before = row?.check;
  const check = { misses: (before?.misses ?? 0) + 1, lastMiss: { id, expected, found, at: new Date().toISOString() } };
  if (source === "published" || (row?.id === id && row.published)) {
    const ids = distrustedIds(storage).add(id);
    try {
      storage?.setItem(DISTRUSTED, JSON.stringify([...ids]));
    } catch {
      // Not kept: the saved copy is gone all the same.
    }
  }
  await db.remove(id);
  const next = { folder: "browser", ...(row?.handle && { handle: row.handle }), check };
  await db.install(next);
  return { result: "miss", ms, row: next };
}
