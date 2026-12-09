import path from "node:path";
import { scanBank, parseObject } from "./bank.js";
const stem = (p) => path.posix.parse(p).name;
// `onMedia(id, offset, length)` hears of each recording the bank holds, and
// `onSource(id, banked)` of each one its objects play (bank-blocks.js
// source()).
export function parseSoundbank(file, bytes, diagnostics = false, onMedia, onSource) {
  const objects = [];
  let settings = null;
  const bank = stem(file),
    hierarchy = diagnostics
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
        ? (chunk) => hierarchy.chunks.push(chunk)
        : undefined,
      onMedia(id, offset, length) {
        onMedia?.(id, offset, length);
        hierarchy?.embeddedMedia.push({ id, offset, length });
      },
      onObject: (type, bytes, offset) => {
        const parsed = catalogBank ? parseObject(type, bytes, bank, onSource) : null;
        if (diagnostics)
          hierarchy.objects.push({
            id: String(bytes.readUInt32LE()),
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
