import type { ArchiveEntry } from "../types/catalog.d.ts";

// What an index's music is on disk: the SHA-256 (hex) of where each of its
// recordings lies (catalog.entries) and of the first bytes found there. Two
// copies of an archive give the same fingerprint when the index made from
// one finds its music in the other, whatever else differs between them (the
// launcher rewrites files that are not music, and moves the directory with
// them). An archive is opened by its end records (index layout 10), which
// copies of one build share; this is how the players check, in the
// background, that the index they opened with is the archive's own
// (browser/music-check.ts, desktop/install-service.ts musicCheck), and what
// a snapshot keeps as `archive.music` (extractor/snapshot.ts).
//
// A couple of thousand small reads, in the order they lie in the archive:
//   read(offset, length)  bytes, or a promise of bytes
//   digest(bytes)         the SHA-256 of bytes, or a promise of it
export const HEAD_BYTES = 256;

export async function musicFingerprint(entries: Record<string, ArchiveEntry>, read: (offset: number, length: number) => Uint8Array | Promise<Uint8Array>, digest: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array | ArrayBuffer | Promise<Uint8Array | ArrayBuffer>) {
  const places = new Map<string, { at: number; length: number }>();
  for (const entry of Object.values(entries)) {
    const stored = entry.method === 0 && !entry.encrypted;
    const at = entry.offset + (stored ? entry.start ?? 0 : 0);
    const length = Math.min(HEAD_BYTES, stored ? entry.length ?? entry.packed : entry.packed);
    const fields = [entry.offset, entry.start ?? "", entry.packed, entry.size, entry.method, length];
    if (entry.encrypted) fields.push("encrypted");
    if (!stored && entry.length != null) fields.push(entry.length);
    const line = fields.join("|") + "\n";
    places.set(line, { at, length });
  }
  const sorted = [...places].sort(([x, a], [y, b]) => a.at - b.at || (x < y ? -1 : x > y ? 1 : 0));
  const encoder = new TextEncoder();
  const parts = [];
  let total = 0;
  for (const [line, { at, length }] of sorted) {
    const head = encoder.encode(line), bytes = await read(at, length);
    if (bytes.length !== length) throw Error("Incomplete archive read");
    parts.push(head, bytes);
    total += head.length + length;
  }
  const all = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) all.set(part, (pos += part.length) - part.length);
  const hash = new Uint8Array(await digest(all));
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}
