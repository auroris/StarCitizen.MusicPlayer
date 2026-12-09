import test from "node:test";
import assert from "node:assert/strict";
import { discover } from "./helpers/steps.js";
import { indexRecordings } from "./helpers/steps.js";
import { skipLog } from "../extractor/skipped.js";
import { skippedText } from "../extractor/cli-options.js";

// A 16-bit mono PCM recording of `frames` silent frames.
function pcm(frames = 4) {
  const b = Buffer.alloc(44 + frames * 2);
  b.write("RIFF");
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(48000, 24);
  b.writeUInt32LE(96000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(frames * 2, 40);
  return b;
}

test("the skip log counts by kind and reason and names the first", async () => {
  const log = skipLog();
  log.add("recording", "1", Error("Bad header"));
  log.add("recording", "2", Error("Bad header"));
  log.add("recording", "3", Error("Incomplete recording"));
  log.add("xml", "a.xml", "not an Error");
  assert.deepEqual(log.rows(), [
    { kind: "recording", reason: "Bad header", count: 2, first: "1" },
    { kind: "recording", reason: "Incomplete recording", count: 1, first: "3" },
    { kind: "xml", reason: "not an Error", count: 1, first: "a.xml" },
  ]);
});

test("unreadable recordings are left out, counted and reported", async () => {
  const files = { "good.wem": pcm(), "bad.wem": Buffer.from("not a recording at all"), "worse.wem": Buffer.alloc(12) };
  const { media, skipped } = await indexRecordings(
    { read: (file) => files[file], descriptor: () => ({ offset: 0, packed: 1, size: 1, method: 0 }) },
    new Set(["1", "2", "3"]),
    { wem: new Map([["1", "good.wem"], ["2", "bad.wem"], ["3", "worse.wem"]]), embedded: new Map(), standalone: [] },
    () => {},
  );
  assert.deepEqual(Object.keys(media), ["1"]);
  assert.deepEqual(skipped, [{ kind: "recording", reason: "Unsupported recording header", count: 2, first: "2" }]);
  assert.equal(skippedText(skipped[0]),
    "Skipped 2 unreadable recordings (Unsupported recording header), first: 2");
});

test("unparseable unselected XML is counted; XML without music is not read at all", async () => {
  const read = (entries) => {
    const files = new Map(Object.entries(entries).map(([k, v]) => [k, Buffer.from(v, "latin1")]));
    return { files, read: (file) => files.get(file) };
  };
  const { skipped } = await discover(read({
    "Data/Libs/GameAudio/Empty.xml": '<?xml version="1.0"?><!-- music -->',
    "Data/Libs/GameAudio/Blank.xml": "",
  }));
  assert.deepEqual(skipped, [{
    kind: "xml", reason: "Invalid XML: no root element", count: 1, first: "Data/Libs/GameAudio/Empty.xml",
  }]);
  assert.equal(skippedText(skipped[0]),
    "Skipped 1 unreadable XML file (Invalid XML: no root element), first: Data/Libs/GameAudio/Empty.xml");
  assert.deepEqual((await discover(read({ "Data/Libs/GameAudio/Blank.xml": "" }))).skipped, []);
});
