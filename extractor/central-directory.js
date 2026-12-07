import { entryMetadata } from "./p4k-entry.js";

// Archive names become output paths, so nothing may escape the destination.
export const unsafeArchivePath = (name) =>
  name.startsWith("/") ||
  name.includes(":") ||
  name.split("/").some((v) => v === ".." || v === ".");

// Parses central directory records into a name -> entry map. Backslashes are
// normalized to "/", folders are skipped and only names passing filter are kept.
export function parseCentralDirectory(dir, filter = () => true) {
  const files = new Map();
  for (let p = 0; p < dir.length; ) {
    if (p + 46 > dir.length) throw Error("Truncated archive directory");
    if (dir.readUInt32LE(p) !== 0x02014b50)
      throw Error("Invalid central directory entry");
    const nameLength = dir.readUInt16LE(p + 28),
      extraLength = dir.readUInt16LE(p + 30);
    const x = p + 46 + nameLength,
      next = x + extraLength + dir.readUInt16LE(p + 32);
    if (next > dir.length) throw Error("Truncated archive directory");
    const name = dir.toString("utf8", p + 46, x).replaceAll("\\", "/");
    if (filter(name) && !name.endsWith("/")) {
      if (unsafeArchivePath(name)) throw Error("Invalid archive path");
      files.set(name, {
        ...entryMetadata(dir, p, dir.subarray(x, x + extraLength)),
        method: dir.readUInt16LE(p + 10),
        crc: dir.readUInt32LE(p + 16),
      });
    }
    p = next;
  }
  return files;
}
