import type { EntryMap } from "./central-directory.ts";
import type { scanBank } from "./bank-chunks.ts";

import { crc32 } from "node:zlib";

// Archive-level comparison of one file; otherFiles is absent when nothing is compared.
export function fileDifference(files: EntryMap, otherFiles: EntryMap | undefined, file: string) {
  if (!otherFiles) return "uncompared";
  const a = files.get(file),
    b = otherFiles.get(file);
  return !b
    ? "added"
    : a?.crc === b.crc && a.size === b.size
      ? "unchanged"
      : "changed";
}

// Object ID -> "type/crc" for every object scan reports in a bank.
export function bankSignatures(bytes: Buffer, scan: typeof scanBank) {
  const result = new Map<number, string>();
  scan(bytes, {
    onObject: (type, data) =>
      result.set(data.readUInt32LE(), type + "/" + crc32(data)),
  });
  return result;
}

export function diffSignatures(a: Map<number, string>, b: Map<number, string>) {
  return {
    added: [...a.keys()].filter((id) => !b.has(id)).sort((a, b) => a - b),
    removed: [...b.keys()].filter((id) => !a.has(id)).sort((a, b) => a - b),
    changed: [...a.keys()]
      .filter((id) => b.has(id) && a.get(id) !== b.get(id))
      .sort((a, b) => a - b),
  };
}
