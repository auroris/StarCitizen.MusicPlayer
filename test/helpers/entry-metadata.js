import { checkEntryAt } from "../../extractor/p4k-entry.ts";

// The entry of the record at `p` of `directory` as a plain object, its extra
// field being bytes [start, end) of `bytes`, as p4k-entry.js reads it: for
// tests that compare entries and views with it.
export function entryMetadataAt(directory, p, bytes, start, end) {
  const { size, packed, header, encrypted } = checkEntryAt(directory, p, bytes, start, end);
  return { size, packed, header, encrypted };
}
export const entryMetadata = (directory, p, extra) => entryMetadataAt(directory, p, extra, 0, extra.length);
