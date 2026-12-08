import { identityOf, sameArchive } from "../public/index-snapshot.js";

// The index a picked archive opens with, the cheapest that is its own:
//
//   "saved"      one kept here from an earlier visit, mounted as it is;
//   "published"  one this site publishes for the same archive, downloaded
//                now: seconds, where building one takes far longer;
//   "built"      one built now from the archive.
//
// An index is an archive's own when it was made from an archive of the same
// size and directory hash (sameArchive), by a player of the same index
// layout: an older layout lacks what this player reads, so it is built anew,
// as the desktop app does. `archive` is what the worker's `open` answered,
// { layout, build, size, hash }.
//
// Answers { data, source, save }: `data` is the index as it is stored
// ({ format, version, channel, archive, catalog }), mounted in the worker
// (`client`), and `save` says it is not yet what `db` holds for this browser.
//
// The web player is handed Data.p4k alone, so it cannot read the game build
// from the install as the desktop app does. A published index of the same
// archive says it: one that is used brings its own name, and one that is not
// (an older layout, a failed download) still names the index built here, so
// both players file an archive under one id.
//
//   db           the version store, or undefined without browser storage
//   cachedId     the id `db` holds for this browser's last archive
//   published()  a promise of the published list (browser/published.js)
//   download(row) a promise of one published index
//   onStage(stage, row)  hears "published" before a download and "index"
//                before a build
export async function archiveIndex({ archive, client, db, cachedId, published, download, onStage = () => {} }) {
  const own = (id) => {
    const known = identityOf(id);
    return known && sameArchive(known, archive) ? known : null;
  };
  if (db) {
    // A named index before one known only by its hash.
    const rows = (await db.versions())
      .filter((row) => own(row.id)?.layout === archive.layout)
      .sort((a, b) => (own(b.id).build != null) - (own(a.id).build != null));
    for (const row of rows) {
      const saved = await db.get(row.id);
      // Only an index made or checked against this archive here is trusted
      // with where its recordings are; an imported one is not.
      if (saved?.origin !== "local") continue;
      await client.call("mount", saved.catalog.entries);
      return { data: saved, source: "saved", save: row.id !== cachedId };
    }
  }
  // Offline, or nothing published: the archive itself will do.
  const rows = await published().then((list) => (Array.isArray(list) ? list : []), () => []);
  let named;
  for (const row of rows) {
    const known = own(row?.id);
    if (!known) continue;
    // Usable or not, it says which build the archive is.
    if (known.build != null && typeof row.channel === "string" && typeof row.build === "string")
      named ??= { row, known };
    if (known.layout !== archive.layout) continue;
    try {
      onStage("published", row);
      const data = await download(row);
      // The offsets came from another copy of the archive: the worker looks
      // before it takes them.
      if (await client.call("adopt", data.catalog.entries)) return { data, source: "published", save: true };
    } catch {
      // That one could not be had. Another may be; failing that, the index
      // is built here.
    }
  }
  onStage("index");
  const catalog = await client.call("index");
  return {
    data: named
      ? {
          format: "sc-music-index", version: 1, channel: named.row.channel,
          archive: { ...archive, build: named.known.build },
          catalog: { ...catalog, build: catalog.build ?? named.row.build },
        }
      : { format: "sc-music-index", version: 1, channel: "Data.p4k", archive, catalog },
    source: "built",
    save: true,
  };
}
