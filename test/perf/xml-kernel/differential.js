// The kernel against extractor/xml.js on every XML file the scan looks into,
// in each install named, every file parsed whether or not its words would
// have sent it to be: the words it finds, and for each file it is sure of,
// the elements it found against the same elements of the parser's tree, and
// what declaredNames, triggerEvents and referencedFiles make of both. A file
// it is not sure of is allowed; one where the two differ never is.
//
//   node test/perf/xml-kernel/differential.js <install folder>...
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Archive, musicPath } from "../../../extractor/archive.js";
import { isSelectedSource } from "../../../extractor/discovery.js";
import { oracleXml as xml, pruned } from "../../../extractor/xml-oracle.js";
import { declaredNames, triggerEvents, referencedFiles } from "../../../extractor/game-audio-xml.js";
import { xmlScanner } from "../../../extractor/xml-kernel.js";

import { XML_WORDS as WORDS } from "../../../extractor/discovery.js";
import { READ_ELEMENTS as TAGS } from "../../../extractor/game-audio-xml.js";

// Everything a comparison looks at, as one string: attrs as entries, so a
// prototype-less object compares as the plain one it stands for, and
// whether each is prototype-less.
const shape = (node) => JSON.stringify(node, (key, value) =>
  key === "attrs" ? [Object.getPrototypeOf(value) === null, Object.entries(value)] : value);
const uses = (root) => JSON.stringify({
  names: [...declaredNames(root)],
  triggers: [...triggerEvents(root)].map((row) => JSON.stringify(row.trigger) + JSON.stringify(row.event)),
  files: [...referencedFiles(root)],
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const kernel = xmlScanner({ words: WORDS, tags: TAGS });
  let failed = 0;
  for (const install of process.argv.slice(2)) {
    const archive = new Archive(install, musicPath);
    const { named = archive.files } = archive.files;
    const paths = [...named.keys()].filter(musicPath).filter((f) => {
      const lower = f.toLowerCase();
      return lower.endsWith(".xml") && (isSelectedSource(f) || lower.includes("/gameaudio/"));
    });
    const tally = { files: 0, bytes: 0, sure: 0, notSure: 0, notSureBytes: 0, parserFailed: 0, differ: 0, wordsDiffer: 0, wouldParse: 0, wouldParseBytes: 0, notSureOfThose: 0, notSureOfThoseBytes: 0 };
    const reasons = new Map();
    for (const file of paths) {
      const bytes = archive.read(file);
      tally.files++;
      tally.bytes += bytes.length;
      const text = bytes.toString("latin1");
      const musical = /music|jukebox|soundtrack|piano/i.test(text), namedWords = /Wwise(?:State|Switch|Rtpc)/.test(text);
      const found = kernel.scan(bytes, true);
      if (found.groups !== (musical ? 1 : 0) + (namedWords ? 2 : 0)) {
        tally.wordsDiffer++;
        console.log("WORDS DIFFER", file, found.groups, musical, namedWords);
      }
      const parsedByIndex = isSelectedSource(file) || musical || namedWords;
      if (parsedByIndex) (tally.wouldParse++, (tally.wouldParseBytes += bytes.length));
      let full, error;
      try {
        full = xml(bytes);
      } catch (e) {
        error = e;
      }
      if (!found.sure) {
        tally.notSure++;
        tally.notSureBytes += bytes.length;
        if (parsedByIndex) (tally.notSureOfThose++, (tally.notSureOfThoseBytes += bytes.length));
        const why = found.cry ? "cryxml" : text.includes("&") ? "&" : text.includes("<!") ? "<!" : text.charCodeAt(0) === 0xef ? "bom/other" : "other";
        reasons.set(why, (reasons.get(why) ?? 0) + 1);
        continue;
      }
      tally.sure++;
      if (error) {
        tally.parserFailed++;
        tally.differ++;
        console.log("DIFFER: the parser failed where the kernel was sure", file, error.message);
        continue;
      }
      const mine = found.root(), theirs = pruned(full, TAGS);
      if (shape(mine) !== shape(theirs) || uses(mine) !== uses(full)) {
        tally.differ++;
        console.log("DIFFER", file);
      }
    }
    archive.close();
    failed += tally.differ + tally.wordsDiffer;
    console.log(path.basename(install), JSON.stringify(tally), "not sure:", JSON.stringify(Object.fromEntries(reasons)));
  }
  process.exitCode = failed ? 1 : 0;
}
