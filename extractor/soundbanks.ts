import type { BankVisitors } from "./bank-chunks.ts";
import type { Reader } from "./bank-reader.ts";
import type { GameSyncSettings, WwiseObject } from "../types/catalog.d.ts";
interface Hierarchy {
  source: string;
  chunks: Parameters<NonNullable<BankVisitors["onChunk"]>>[0][];
  objects: Record<string, unknown>[];
  embeddedMedia: { id: number; offset: number; length: number }[];
}

import path from "node:path";
import { scanBank, parseObject } from "./bank.ts";
const stem = (p: string) => path.posix.parse(p).name;
// `onMedia(id, offset, length)` hears of each recording the bank holds, and
// `onSource(id, banked)` of each one its objects play (bank-blocks.ts
// source()).
export function parseSoundbank(file: string, bytes: Buffer, diagnostics = false, onMedia?: BankVisitors["onMedia"], onSource?: Reader["onSource"]) {
  const objects: [number, WwiseObject][] = [];
  let settings: Omit<GameSyncSettings, "names"> | null = null;
  const bank = stem(file),
    hierarchy: Hierarchy | null = diagnostics
      ? {
          source: "sources/" + file,
          chunks: [],
          objects: [],
          embeddedMedia: [],
        }
      : null;
  const catalogBank = !["init", "auxb_verb_music_surround"].includes(bank.toLowerCase());
  if (onMedia || diagnostics || catalogBank || bank.toLowerCase() === "init")
    scanBank(bytes, {
      parseHierarchy: catalogBank,
      // Only Init.bnk carries the project's state and game parameter defaults.
      onSettings: (found) => {
        settings = found;
      },
      onChunk: diagnostics
        ? (chunk) => hierarchy!.chunks.push(chunk)
        : undefined,
      onMedia(id, offset, length) {
        onMedia?.(id, offset, length);
        hierarchy?.embeddedMedia.push({ id, offset, length });
      },
      onObject: (type, bytes, offset) => {
        const parsed = catalogBank ? parseObject(type, bytes, bank, onSource) : null;
        if (hierarchy)
          hierarchy.objects.push({
            id: bytes.readUInt32LE(),
            hircType: type,
            offset,
            length: bytes.length,
            ...parsed?.[1],
          });
        if (parsed) objects.push(parsed);
      },
    });
  return { file, bank, objects, hierarchy, settings };
}
