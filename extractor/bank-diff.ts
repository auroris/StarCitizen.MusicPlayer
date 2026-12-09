import { crc32 } from "node:zlib";

// Archive-level comparison of one file; otherFiles is absent when nothing is compared.
export function fileDifference(files, otherFiles, file) {
  if (!otherFiles) return "uncompared";
  const a = files.get(file),
    b = otherFiles.get(file);
  return !b
    ? "added"
    : a.crc === b.crc && a.size === b.size
      ? "unchanged"
      : "changed";
}

// Object ID -> "type/crc" for every object scan reports in a bank.
export function bankSignatures(bytes, scan) {
  const result = new Map();
  scan(bytes, {
    onObject: (type, data) =>
      result.set(String(data.readUInt32LE()), type + "/" + crc32(data)),
  });
  return result;
}

export function diffSignatures(a, b) {
  return {
    added: [...a.keys()].filter((id) => !b.has(id)).sort(),
    removed: [...b.keys()].filter((id) => !a.has(id)).sort(),
    changed: [...a.keys()]
      .filter((id) => b.has(id) && a.get(id) !== b.get(id))
      .sort(),
  };
}
