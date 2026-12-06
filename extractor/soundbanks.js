import path from "node:path";
import { scanBank, parseObject } from "./bank.js";
const stem = (p) => path.posix.parse(p).name;
export function parseSoundbank(file, bytes, diagnostics = false) {
  const objects = [];
  const bank = stem(file),
    hierarchy = diagnostics
      ? {
          source: "sources/" + file,
          chunks: [],
          objects: [],
          embeddedMedia: [],
        }
      : null;
  const catalogBank = !["Init", "AUXB_VERB_Music_Surround"].includes(bank);
  if (diagnostics || catalogBank)
    scanBank(bytes, {
      parseHierarchy: catalogBank,
      onChunk: diagnostics
        ? (chunk) => hierarchy.chunks.push(chunk)
        : undefined,
      onMedia: diagnostics
        ? (id, offset, length) =>
            hierarchy.embeddedMedia.push({ id, offset, length })
        : undefined,
      onObject: (type, bytes, offset) => {
        const parsed = catalogBank ? parseObject(type, bytes, bank) : null;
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
  return { file, bank, objects, hierarchy };
}
