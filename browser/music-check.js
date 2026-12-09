// The check an index known by an archive's tail gets in the background: an
// archive is opened by its size and the SHA-256 of its last 64 KB (layout 9),
// so a few seconds after the player starts, the directory is read and hashed
// by a worker of its own and compared with `directory`, the hash an index
// keeps of the directory it was made from. Once for each saved index in this
// browser, and again only when the file's last-modified time changes; a
// changed time alone never stops an index opening.
//
//   - An index with no `directory` (one built here) is given the one found.
//   - One whose `directory` is found is noted as checked.
//   - One whose `directory` is not is a miss: counted on the install row with
//     both hashes, its saved copy removed, a published one distrusted in this
//     browser, and the person asked to open the archive again, which then
//     indexes it anew.
//
// The install row ({ folder: "browser" } in the version store) keeps
// `checked`, the last-modified time last checked, and `check`, the count of
// misses and the last one.
export const CHECK_DELAY = 3000;
const DISTRUSTED = "sc-music-distrusted";

// Ids of published indexes found wanting here (archive-index.js skips them).
export function distrustedIds(storage = globalThis.localStorage) {
  try {
    return new Set(JSON.parse(storage?.getItem(DISTRUSTED) ?? "[]"));
  } catch {
    return new Set();
  }
}

// Whether the index `id` opened for `file` is still to be checked.
export const checkDue = (row, id, file) => row?.id !== id || row.checked !== file.lastModified;

// Checks the index `data` (whose id is `id`, opened from `source`) of `file`
// against its directory. Answers { result: "kept" | "checked" | "miss", ms,
// row }, `row` being the install row as now stored.
export async function checkDirectory({ hashDirectory, bounds, file, data, id, source, db, row, storage = globalThis.localStorage }) {
  const from = performance.now();
  const found = await hashDirectory(file, await bounds());
  const ms = Math.round(performance.now() - from);
  const expected = data.archive.directory;
  if (expected === found || expected === undefined) {
    const next = { ...row, folder: "browser", id, checked: file.lastModified };
    if (expected === undefined) await db.save({ ...data, archive: { ...data.archive, directory: found } }, next);
    else await db.install(next);
    return { result: expected === undefined ? "kept" : "checked", ms, row: next };
  }
  const before = row?.check ?? {};
  const check = { misses: (before.misses ?? 0) + 1, lastMiss: { id, expected, found, at: new Date().toISOString() } };
  if (source === "published") {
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
