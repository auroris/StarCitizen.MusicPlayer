// The index layout: raise it when the catalog changes shape, or what names
// an archive (8: music objects' effect lists and effect plug-in parameters;
// 9: an archive is its size and the SHA-256 of its tail, not of its
// directory; 10: an archive is its size and what its end records say, the
// count of its files and the length of its directory, zip64-directory.cjs
// readTail, checked by the music it holds, music-fingerprint.js), and accept the new
// number where saved and imported indexes are read (LAYOUTS in
// public/index-snapshot.js, public/version-store.js). It is part of what
// names an index: the desktop app's install keys (desktop/install.cjs), the
// web player's archives (browser/archive-session.js) and the snapshots the
// extractor writes (extractor/snapshot.js) all take it from here.
const INDEX_LAYOUT = 10;

module.exports = { INDEX_LAYOUT };
