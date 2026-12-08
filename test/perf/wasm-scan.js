// Times reading an archive's directory with its records walked and names
// tested in WebAssembly (directory-scan.js, which central-directory.js uses
// for name-test.js's filters) against the same walk in script, on a made-up
// directory the size of the game's, under Node's Buffer and the web worker's.
//
//   node --expose-gc test/perf/wasm-scan.js [--entries 1200000] [--share 0.4] [--rounds 9]
//
// "reading" is the whole of parseCentralDirectory with recordings kept by
// number, which is the `parse` stage; "walk and test" is that part alone.
// The script walk is had by giving the filter a byte test with no tables.
import { parseArgs } from "node:util";
import { parseCentralDirectory } from "../../extractor/central-directory.js";
import { directoryScan } from "../../extractor/directory-scan.js";
import { RECORDINGS, musicPath } from "../../extractor/archive-entry.js";
import { directoryRecord } from "../helpers/p4k-builder.js";
import { MB, compare, fillerName, random, wantsCollections, webBuffer } from "./common.js";

const { values } = parseArgs({
  options: {
    entries: { type: "string", default: "1200000" },
    share: { type: "string", default: "0.4" },
    rounds: { type: "string", default: "9" },
  },
});
const rand = random(12345),
  records = [];
for (let i = 0; i < Number(values.entries); i++)
  records.push(directoryRecord({ name: fillerName(i, rand, Number(values.share)), method: i % 5 ? 100 : 0, size: 2_000_000, packed: 1_500_000, header: i * 4096 }, { spare: 136 }));
const native = Buffer.concat(records);
records.length = 0;
const Web = webBuffer(),
  web = Web.from(native.buffer, native.byteOffset, native.length);
console.log(`${Number(values.entries).toLocaleString("en")} entries, ${(native.length / MB).toFixed(0)} MB of directory`);
wantsCollections();

const plain = Object.assign((name) => musicPath(name), { bytes: (d, s, e) => musicPath.bytes(d, s, e) }),
  scan = directoryScan(musicPath.bytes);
function walk(dir) {
  let kept = 0;
  for (let p = 0; p < dir.length; ) {
    const x = p + 46 + dir.readUInt16LE(p + 28);
    if (musicPath.bytes(dir, p + 46, x)) kept++;
    p = x + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
  }
  return kept;
}
for (const [label, dir] of [["Node's Buffer (the desktop app, the CLI)", native], ["the buffer package's (the web worker)", web]]) {
  console.log(label + ":");
  let kept = 0;
  scan(dir, () => kept++);
  if (kept !== walk(dir)) throw Error("The two walks keep different records");
  compare({
    "reading, in script": () => parseCentralDirectory(dir, plain, RECORDINGS),
    "reading, in WebAssembly": () => parseCentralDirectory(dir, musicPath, RECORDINGS),
    "walk and test, in script": () => walk(dir),
    "walk and test, in WebAssembly (copying included)": () => scan(dir, () => {}),
  }, Number(values.rounds));
}
