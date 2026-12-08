// Times what the index's scan stage does to each game-audio XML file once it
// is read and unpacked (discovery.js), piece by piece, on made-up files like
// make-archive.js's: 1,200 of them, 20 MB, one in forty mentioning music.
// Under Node's own Buffer and under the web worker's.
//
//   node test/perf/xml-scan.js [--rounds 7]
//
// What it showed when written: making the latin1 string is nothing under
// Node (2 ms) and most of the stage in the worker (80 to 100 ms), so that is
// the piece worth making faster there, and asking the same questions of the
// bytes (name-test.js) is slower than the regular expressions wherever the
// string is cheap. A browser's own TextDecoder is not Node's: time that in
// the browser, where it made these strings in 8 ms.
import { parseArgs } from "node:util";
import { nameTest } from "../../extractor/name-test.js";
import { xml } from "../../extractor/xml.js";
import { declaredNames, triggerEvents } from "../../extractor/game-audio-xml.js";
import { MB, compare, random, webBuffer } from "./common.js";

const { values } = parseArgs({ options: { rounds: { type: "string", default: "7" } } });

const rand = random(4242),
  files = [];
for (let i = 0; i < 1200; i++) {
  let text = "<ATLConfig>";
  for (let k = 0, rows = 30 + Math.floor(rand() * 300); k < rows; k++)
    text += `<ATLTrigger atl_name="${i % 40 === 0 ? "Play_Music_" : "Play_Ship_"}${i}_${k}"><WwiseEvent wwise_name="Play_SFX_${i}_${k}"/></ATLTrigger>`;
  files.push(Buffer.from(text + "</ATLConfig>"));
}
const Web = webBuffer();
console.log(`${files.length} files, ${(files.reduce((sum, bytes) => sum + bytes.length, 0) / MB).toFixed(1)} MB`);

// The questions discovery asks of each file's text, and the same of its
// bytes. (The second is asked of the bytes whatever the case of its letters,
// which the expression is not; these files have none of its words either way.)
const musical = /music|jukebox|soundtrack|piano/i,
  named = /Wwise(?:State|Switch|Rtpc)/;
const musicalBytes = nameTest({ within: ["music", "jukebox", "soundtrack", "piano"] }).bytes,
  namedBytes = nameTest({ within: ["WwiseState", "WwiseSwitch", "WwiseRtpc"] }).bytes;
const decoder = new TextDecoder("windows-1252");
const count = (set, of) => set.reduce((sum, bytes) => sum + of(bytes), 0);
const asked = (text) => (musical.test(text) ? 1 : 0) + (named.test(text) ? 1 : 0);

for (const [label, set] of [
  ["Node's Buffer (the desktop app, the CLI)", files],
  ["the buffer package's (the web worker)", files.map((bytes) => Web.from(bytes.buffer, bytes.byteOffset, bytes.length))],
]) {
  console.log(label + ":");
  const texts = set.map((bytes) => bytes.toString("latin1")),
    wanted = set.filter((bytes) => musicalBytes(bytes));
  compare({
    "the latin1 string of each file": () => count(set, (bytes) => bytes.toString("latin1").length),
    "the two expressions over each string": () => texts.reduce((sum, text) => sum + asked(text), 0),
    "string and expressions, as discovery does it": () => count(set, (bytes) => asked(bytes.toString("latin1"))),
    "the same two questions asked of the bytes": () => count(set, (bytes) => (musicalBytes(bytes) ? 1 : 0) + (namedBytes(bytes) ? 1 : 0)),
    "Node's TextDecoder for the string, and the expressions": () => count(set, (bytes) => asked(decoder.decode(bytes))),
    [`parsing the ${wanted.length} files that say music, and their triggers`]: () => count(wanted, (bytes) => {
      const tree = xml(bytes);
      let rows = 0;
      for (const _ of declaredNames(tree)) rows++;
      for (const { trigger, event } of triggerEvents(tree)) if (/music/i.test(JSON.stringify(trigger) + JSON.stringify(event))) rows++;
      return rows;
    }),
  }, Number(values.rounds));
}
