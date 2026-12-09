// How the players read XML before xml-kernel.c, kept as the judge of it:
// fast-xml-parser for trees, and expressions for the words. 
// test/perf/xml-kernel/differential.js and fuzz.js compare the two on real
// and made-up files, and `npm run extract -- --snapshot` reads every file the
// index looks into both ways (judge(), below, which discovery.js's looker
// calls). fast-xml-parser is a development dependency: nothing the players
// run imports this.
import { isCryXml, readCryXml } from "./cryxml.js";
import { xml } from "./xml.js";
import { declaredNames, triggerEvents, referencedFiles, READ_ELEMENTS } from "./game-audio-xml.js";
import { XMLParser } from "fast-xml-parser";
const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseTagValue: false,
});
export function oracleXml(bytes) {
  if (isCryXml(bytes)) return readCryXml(bytes);
  function convert(entries) {
    return entries
      .filter((e) => !Object.keys(e)[0].startsWith("?") && !("#text" in e))
      .map((e) => {
        const tag = Object.keys(e)[0];
        return {
          tag,
          attrs: e[":@"] ?? {},
          children: convert(e[tag]),
          text: e[tag].find((x) => "#text" in x)?.["#text"] ?? "",
        };
      });
  }
  const root = convert(parser.parse(bytes))[0];
  if (!root) throw Error("XML document has no root element");
  return root;
}

// The elements of a whole tree that xml-kernel.c hands the index, as its
// records make them (xml-kernel.js tree()), for comparing.
export function pruned(full, tags) {
  const wanted = new Set(tags);
  const root = { tag: "", attrs: {}, children: [], text: "" };
  (function walk(node, own, nearest) {
    let mine = null;
    if (wanted.has(node.tag)) {
      mine = { tag: node.tag, attrs: node.attrs, children: [], text: "" };
      const holder = own ?? nearest ?? root;
      if (own || holder === root) holder.children.push(mine);
      else holder.children.push({ tag: "", attrs: {}, children: [mine], text: "" });
    }
    for (const child of node.children) walk(child, mine, mine ?? nearest);
  })(full, null, null);
  return root;
}

// Why the kernel's elements (`root`) are not those of the parser's whole
// tree (`full`), or null when they are: the elements, attribute by attribute
// and whether their objects have a prototype, and what game-audio-xml.js
// makes of them, as discovery.js uses it.
export function sameElements(root, full, tags) {
  const shape = (node) => JSON.stringify(node, (key, value) =>
    key === "attrs" ? [Object.getPrototypeOf(value) === null, Object.entries(value)] : value);
  const uses = (node) => JSON.stringify({
    names: [...declaredNames(node)],
    triggers: [...triggerEvents(node)].map((row) => JSON.stringify(row.trigger) + JSON.stringify(row.event)),
    files: [...referencedFiles(node)],
  });
  if (shape(root) !== shape(pruned(full, tags))) return "the elements read";
  if (uses(root) !== uses(full)) return "the names, triggers or files they declare";
  return null;
}

// The words as the scan once tested them, on the file as a Latin-1 string.
export const MUSICAL = /music|jukebox|soundtrack|piano/i,
  NAMED = /Wwise(?:State|Switch|Rtpc)/;

// Checks what discovery.js's looker made of one file (`mine`: the words and
// the elements read) against the old way, throwing where they differ: the
// words by the expressions, and the elements by fast-xml-parser's tree; a
// file the kernel refused must be one the parser refuses too.
export function judge(bytes, selected, file, mine) {
  const differ = (why) => {
    throw Error(`The XML kernel and the parser differ on ${file}: ${why}. Index without it (an older build) and report this.`);
  };
  const text = bytes.toString("latin1");
  if (mine.musical !== (selected || MUSICAL.test(text)) || mine.named !== NAMED.test(text)) differ("the words found");
  if (!mine.musical && !mine.named) return;
  let full, refused;
  try {
    full = oracleXml(bytes);
  } catch (error) {
    refused = error;
  }
  if (mine.root) {
    if (refused) differ("the parser refuses it (" + refused.message + ")");
    const why = sameElements(mine.root, full, READ_ELEMENTS);
    if (why) differ(why);
  } else if (!refused && !isCryXml(bytes)) {
    try {
      xml(bytes);
    } catch (error) {
      differ("the kernel refuses it (" + error.message + ")");
    }
  }
}
