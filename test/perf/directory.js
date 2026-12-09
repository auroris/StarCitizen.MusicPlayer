// Times what an index does with an archive's directory, on a made-up one the
// size of the game's: reading it into entries (central-directory.js), what
// discovery makes of the names (discovery.js), and as many look-ups as an
// index asks for. Under Node's own Buffer, which is the desktop app's, and
// under the web worker's.
//
//   node --expose-gc test/perf/directory.js [--entries 1200000] [--share 0.4] [--rounds 7]
//
// --share is how many of the names are recordings named by number: what the
// time depends on most, and not known for the game's archive from here. The
// profile of a real index gives it as externalRecordings.
//
// It also says what each way of holding the directory keeps in memory.
import { parseArgs } from "node:util";
import { parseCentralDirectory } from "../../extractor/central-directory.ts";
import { RECORDINGS, musicPath } from "../../extractor/archive-entry.ts";
import { discover } from "../../extractor/discovery.ts";
import { directoryRecord } from "../helpers/p4k-builder.js";
import { MB, compare, fillerName, random, wantsCollections, webBuffer } from "./common.js";

const { values } = parseArgs({
  options: {
    entries: { type: "string", default: "1200000" },
    share: { type: "string", default: "0.4" },
    rounds: { type: "string", default: "7" },
  },
});
const ENTRIES = Number(values.entries),
  SHARE = Number(values.share),
  ROUNDS = Number(values.rounds);

// The directory alone: its records, as long as the game's, of entries that
// are nowhere.
const rand = random(12345),
  records = [];
for (let i = 0; i < ENTRIES; i++)
  records.push(directoryRecord(
    { name: fillerName(i, rand, SHARE), method: i % 5 ? 100 : 0, size: 2_000_000, packed: 1_500_000, header: i * 4096 },
    { spare: 136 }));
const native = Buffer.concat(records);
records.length = 0;
const Web = webBuffer(),
  web = Web.from(native.buffer, native.byteOffset, native.length);
console.log(`${ENTRIES.toLocaleString("en")} entries, ${(native.length / MB).toFixed(0)} MB of directory, ${SHARE * 100}% of the names recordings`);
wantsCollections();

// An archive of nothing but its directory: discovery reads no file of it,
// there being no XML among these names.
const unread = (files) => ({ files, read: (name) => { throw Error("Nothing is read here: " + name); } });
// As many recordings as the game's music has, spread over the directory.
const ids = [];
{
  const { wem } = discover(unread(parseCentralDirectory(native, musicPath)));
  const step = Math.max(1, Math.floor(wem.size / 1700));
  let k = 0;
  for (const id of wem.keys()) if (k++ % step === 0) ids.push(id);
}
function index(dir, options) {
  const files = parseCentralDirectory(dir, musicPath, options);
  const { wem, externalRecordings } = discover(unread(files));
  let found = 0;
  for (const id of ids) if (wem.has(id) && files.get(wem.get(id))) found++;
  return { found, externalRecordings };
}
{
  const [made, kept] = [index(native), index(native, RECORDINGS)];
  if (made.found !== ids.length || kept.found !== ids.length || made.externalRecordings !== kept.externalRecordings)
    throw Error("The two ways of reading the directory do not find the same recordings");
  console.log(`${made.externalRecordings.toLocaleString("en")} recordings; ${ids.length} of them asked for in each run`);
}

for (const [label, dir] of [["Node's Buffer (the desktop app, the CLI)", native], ["the buffer package's (the web worker)", web]]) {
  console.log(label + ":");
  compare({
    "every name made: read, discovery, look-ups": () => index(dir),
    "recordings kept by number: the same": () => index(dir, RECORDINGS),
    "  of that, reading the directory": () => parseCentralDirectory(dir, musicPath, RECORDINGS),
    "  of that, going through the records and testing each name": () => {
      let kept = 0;
      for (let p = 0; p < dir.length; ) {
        const x = p + 46 + dir.readUInt16LE(p + 28);
        if (musicPath.bytes(dir, p + 46, x)) kept++;
        p = x + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
      }
      return kept;
    },
  }, ROUNDS);
}

// What is kept hold of once the directory is read.
if (globalThis.gc) {
  const held = (read) => {
    globalThis.gc();
    const before = process.memoryUsage();
    const files = read();
    globalThis.gc();
    const after = process.memoryUsage();
    return [files, `${((after.heapUsed - before.heapUsed) / MB).toFixed(0)} MB of objects, ${((after.arrayBuffers - before.arrayBuffers) / MB).toFixed(0)} MB of buffers`];
  };
  const [every, everyHeld] = held(() => parseCentralDirectory(native, musicPath));
  const [numbered, numberedHeld] = held(() => parseCentralDirectory(native, musicPath, RECORDINGS));
  const directory = (native.length / MB).toFixed(0) + " MB";
  console.log("kept in memory:");
  console.log(`  every name made:           ${everyHeld}; the directory's ${directory} can go`);
  console.log(`  recordings kept by number: ${numberedHeld}; the directory's ${directory} stays`);
  if (every.size !== numbered.size) throw Error("The two hold different numbers of names");
}
