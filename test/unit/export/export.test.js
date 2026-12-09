import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { writeStaged } from "../../../extractor/staged-output.ts";
import { exportCatalog } from "../../../extractor/export.ts";
import { parseCliOptions } from "../../../extractor/cli-options.ts";

test("catalog exports retain playback files and only the requested reports", async (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "sc-catalog-test-"));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const source = "mods/JukeboxMusic/track.ogg";
  const archive = {
    folder: "PTU",
    files: new Map([[source, { crc: 1, size: 4 }]]),
    read: () => Buffer.from("OggS"),
    descriptor: () => ({}),
  };
  for (const mode of ["default", "compare", "research"]) {
    const out = path.join(parent, mode);
    const args = ["--install", "PTU", "--output", out];
    if (mode === "research") args.push("--keep-research");
    const { keepResearch } = parseCliOptions(args);
    await exportCatalog(archive, mode === "compare" ? archive : null, out, () => {}, keepResearch);
    const manifest = JSON.parse(fs.readFileSync(path.join(out, "catalog.json")));
    for (const field of ["events", "segments", "objects", "media", "gameSync"])
      assert.ok(fs.existsSync(path.join(out, manifest[field])));
    assert.equal(manifest.recordings, "wem");
    assert.equal(fs.readFileSync(path.join(out, manifest.standalone[0].audio), "utf8"), "OggS");
    assert.equal(fs.existsSync(path.join(out, "gameplay-references.json")), mode === "research");
    for (const [field, name] of [["assetDiff", "live-diff.json"], ["objectDiff", "bank-object-diff.json"]]) {
      assert.equal(manifest[field], mode === "default" ? undefined : name);
      assert.equal(fs.existsSync(path.join(out, name)), mode !== "default");
    }
  }
});

test("a failed export leaves nothing behind", async (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "sc-export-test-"));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  await assert.rejects(
    writeStaged(path.join(parent, "catalog"), async (out) => {
      fs.mkdirSync(path.join(out, "audio"), { recursive: true });
      fs.writeFileSync(path.join(out, "audio", "1.wem"), "partial");
      throw Error("archive closed");
    }),
    /archive closed/,
  );
  assert.deepEqual(fs.readdirSync(parent), []);
});

// A Wwise Vorbis recording's header: stereo, 48 kHz, `frames` long.
function wem(frames) {
  const b = Buffer.alloc(12 + 8 + 66 + 8 + 4);
  b.write("RIFF", 0, "latin1");
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8, "latin1");
  b.writeUInt32LE(66, 16);
  b.writeUInt16LE(0xffff, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(48000, 24);
  b.writeUInt32LE(frames, 44);
  b.write("data", 86, "latin1");
  b.writeUInt32LE(4, 90);
  return b;
}

test("recordings are exported as the game's own files, with what the player needs to read them in ranges", async (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "sc-wem-test-"));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const file = "Data/Sounds/wwise/Media/7.wem",
    bytes = wem(96000);
  const out = path.join(parent, "catalog");
  const { exportArtifacts, recordingFile } = await import("../../../extractor/artifacts.ts");
  const { indexRecordings } = await import("../../helpers/steps.js");
  const archive = { read: () => bytes, descriptor: () => ({ offset: 0, size: bytes.length }) };
  const { media, recordings } = await indexRecordings(archive, new Set(["7"]),
    { wem: new Map([["7", file]]), embedded: new Map(), standalone: [] }, () => {}, exportArtifacts(out, false));
  assert.equal(recordingFile("7"), "audio/7.wem");
  assert.deepEqual(fs.readFileSync(path.join(out, "audio", "7.wem")), bytes, "as the archive has it: nothing is decoded");
  assert.deepEqual(fs.readdirSync(out), ["audio"], "and nowhere else");
  assert.equal(recordings.get("7").bytes, bytes.length);
  assert.equal(media[7].durationSeconds, 2);
});
