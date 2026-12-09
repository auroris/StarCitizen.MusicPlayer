export interface BankVisitors {
  onMedia?: (id: number, offset: number, length: number) => void;
  onObject?: (type: number, bytes: Buffer, offset: number) => void;
  onChunk?: (chunk: { tag: string; offset: number; length: number }) => void;
  onSettings?: (settings: ReturnType<typeof parseSettings>) => void;
  parseHierarchy?: boolean;
}

// Soundbank chunk walker: hands STMG, HIRC objects and embedded media to
// the caller's callbacks.
import { parseSettings } from "./bank-settings.ts";
import { BANK_VERSION } from "./bank-layout.ts";

export function scanBank(
  bytes: Buffer,
  { onMedia, onObject, onChunk, onSettings, parseHierarchy }: BankVisitors = {},
) {
  let index, data, dataEnd;
  for (let p = 0; p < bytes.length;) {
    if (p + 8 > bytes.length) throw Error("Invalid soundbank chunk");
    const tag = bytes.toString("ascii", p, p + 4),
      start = p + 8,
      end = start + bytes.readUInt32LE(p + 4);
    if (end > bytes.length) throw Error("Invalid soundbank chunk");
    onChunk?.({ tag, offset: start, length: end - start });
    if (tag === "BKHD" && (parseHierarchy || onSettings)) {
      if (end - start < 4) throw Error("Invalid soundbank header");
      if (bytes.readUInt32LE(start) !== BANK_VERSION)
        throw Error(
          "Unsupported Wwise bank version " + bytes.readUInt32LE(start),
        );
    }
    if (tag === "STMG" && onSettings)
      onSettings(parseSettings(bytes.subarray(start, end)));
    if (tag === "DIDX") index = bytes.subarray(start, end);
    if (tag === "DATA") [data, dataEnd] = [start, end];
    if (tag === "HIRC" && onObject) {
      if (end - start < 4) throw Error("Invalid HIRC chunk");
      for (let j = start + 4; j < end;) {
        if (j + 5 > end) throw Error("Invalid HIRC object size");
        const size = bytes.readUInt32LE(j + 1);
        if (size < 4 || j + 5 + size > end) throw Error("Invalid HIRC object size");
        onObject(bytes[j], bytes.subarray(j + 5, j + 5 + size), j + 5);
        j += 5 + size;
      }
    }
    p = end;
  }
  if (index && data && dataEnd !== undefined && onMedia)
    for (let i = 0; i + 12 <= index.length; i += 12) {
      const start = data + index.readUInt32LE(i + 4),
        length = index.readUInt32LE(i + 8);
      if (start + length <= dataEnd)
        onMedia(index.readUInt32LE(i), start, length);
    }
}
