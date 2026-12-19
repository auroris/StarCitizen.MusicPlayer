import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { parseCliOptions, archiveFilter, progressText } from "../../../extractor/cli-options.ts";

test("--setup wins over every other option", () => {
  assert.deepEqual(parseCliOptions(["--setup"]), { setup: true });
  assert.deepEqual(parseCliOptions(["--setup", "--output", " "]), { setup: true });
});

test("an export resolves its install, output and comparison folders", () => {
  assert.deepEqual(parseCliOptions(["--install", "LIVE", "--output", "out", "--compare", "PTU"]), {
    setup: false,
    folder: path.resolve("LIVE"),
    dest: path.resolve("out"),
    indexOnly: undefined,
    snapshot: false,
    keepResearch: false,
    compare: path.resolve("PTU"),
  });
  const indexOnly = parseCliOptions(["--install=LIVE", "--output=o.json", "--index-only", "--compare="]);
  assert.equal(indexOnly.indexOnly, true);
  assert.equal(indexOnly.compare, undefined);
  assert.equal(parseCliOptions(["--install=LIVE", "--output=snapshots/LIVE.json.gz", "--snapshot"]).snapshot, true);
});

test("missing folders are reported with the CLI's messages", () => {
  assert.throws(() => parseCliOptions([]), { message: "--install must specify the folder containing Data.p4k" });
  assert.throws(() => parseCliOptions(["--install", ""]), { message: "--install must specify the folder containing Data.p4k" });
  for (const output of [[], ["--output", "  "]])
    assert.throws(() => parseCliOptions(["--install", "LIVE", ...output]), { message: "--output must specify an unused destination path" });
  assert.throws(() => parseCliOptions(["--bogus"]), { code: "ERR_PARSE_ARGS_UNKNOWN_OPTION" });
});

test("only snapshots accept a folder argument and an automatic destination", () => {
  const snapshot = parseCliOptions(["--snapshot", "Star Citizen/LIVE"]);
  assert.equal(snapshot.folder, path.resolve("Star Citizen/LIVE"));
  assert.equal(snapshot.dest, undefined);
  assert.deepEqual(parseCliOptions(["--install", "Star Citizen/LIVE", "--snapshot"]), snapshot);
  assert.throws(() => parseCliOptions(["--snapshot"]), /install folder/);
  assert.throws(() => parseCliOptions(["--snapshot", "LIVE", "--install", "PTU"]), /one snapshot folder/);
  assert.throws(() => parseCliOptions(["--snapshot", "LIVE", "PTU"]), /one snapshot folder/);
  assert.throws(() => parseCliOptions(["--snapshot", "LIVE", "--output", " "]), /--output/);
  assert.throws(() => parseCliOptions(["--index-only", "--install", "LIVE"]), /--output/);
  assert.throws(() => parseCliOptions(["LIVE", "--output", "out"]), /Unexpected argument/);
});

test("the index filter keeps audio only; exports add DataCore and gameplay scripts", () => {
  const index = archiveFilter(true), full = archiveFilter(false);
  const cases = {
    "Data/Sounds/wwise/MUS_Combat.bnk": [true, true],
    "Data/Game2.dcb": [false, true],
    "Data/Scripts/x/subsumption/a.xml": [false, true],
    "Data/Libs/mission/b.lua": [false, true],
    "Data/scripts/c.soc": [false, true],
    "Data/scripts/c.txt": [false, false],
    "Data/Libs/other/d.xml": [false, false],
  };
  for (const [name, [inIndex, inExport]] of Object.entries(cases)) {
    assert.equal(index(name), inIndex, name);
    assert.equal(full(name), inExport, name);
  }
});

test("progress lines name the step or count banks and recordings", () => {
  assert.equal(progressText({ step: "game" }), "Extracting: game");
  assert.equal(progressText({ step: "dump", done: 2, total: 9 }), "Banks: 2/9");
  assert.equal(progressText({ step: "catalog" }), "Extracting: catalog");
  assert.equal(progressText({ step: "catalog", done: 50, total: 900 }), "Other banks: 50/900");
  assert.equal(progressText({ step: "audio", done: 0, total: 3 }), "Recordings: 0/3");
});
