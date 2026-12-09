import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import { archiveSession } from "../browser/archive-session.js";
import { aesCbcDecryptor } from "../browser/aes.js";
import { Archive, musicPath } from "../extractor/archive.js";
import { buildCatalog } from "../extractor/catalog.js";
import { bank } from "./helpers/bank-builder.js";
import { recording } from "./helpers/fake-wem.js";
import { p4k } from "./helpers/p4k-builder.js";
import { PATHS, themeBank, triggers } from "./helpers/music-archive.js";

const wem = recording({ packets: 2000 }),
  jukebox = Buffer.from("OggS" + "a standalone track".repeat(20));
const JUKEBOX = "mods/JukeboxMusic/Anthem.ogg";
const contents = [
  { name: PATHS.xml, data: triggers, zstd: true, encrypted: true },
  { name: PATHS.bank, data: themeBank([{ media: 123, stream: 2 }]), zstd: true },
  { name: PATHS.wem(123), data: wem, room: 3000 },
  { name: "Data/Sounds/wwise/Dialogue.bnk", data: bank({ media: [[9, Buffer.alloc(64)]] }) },
  { name: JUKEBOX, data: jukebox, room: 100 },
];

// The session on Node's own hashing and decompression and the web player's
// own decryption (browser/aes.js), over an archive in memory. `decoded` lists
// what the decoder was asked for, and `loads` what was loaded: the
// decompressor and the decoder.
const aes = aesCbcDecryptor(Buffer.from("5e7a2002302eeb1a3bb617c30fde1e47", "hex"));
function session(bytes = p4k(contents), { hashRange, digest, reads = [] } = {}) {
  const decoded = [], progress = [], loads = [];
  const { handle } = archiveSession({
    hashRange,
    read: (file, offset, length) => (reads.push([offset, length]), file.bytes.subarray(offset, offset + length)),
    digest: digest ?? (async (data) => createHash("sha256").update(data).digest()),
    decrypt: (data) => Buffer.from(aes(data).buffer),
    async inflater() {
      loads.push("inflater");
      return (data, size) => zlib.zstdDecompressSync(data, { maxOutputLength: Math.max(1, size) });
    },
    async decoder() {
      loads.push("decoder");
      return {
        // Answers with the recording's first bytes, to show which one was read.
        async decode(key, source, want, encoded) {
          decoded.push({ key, size: source.size, want, encoded });
          const wav = new Uint8Array(source.read(0, 16));
          return want ? { wav, piece: { start: want.from, frames: want.frames, total: 9 } } : { wav };
        },
      };
    },
    report: (step) => progress.push(step.step),
  });
  const file = { size: bytes.length, bytes };
  const call = (method, value) => handle({ method, value });
  const stages = async () => (await call("profile")).stages.map((row) => row.stage);
  return { call, file, bytes, decoded, progress, loads, stages };
}

// What the desktop app makes of the same bytes.
function onDisk(t, bytes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-session-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "Data.p4k"), bytes);
  const archive = new Archive(dir, musicPath);
  t.after(() => archive.close());
  return archive;
}

test("opening an archive reads and hashes its directory, and nothing more", async (t) => {
  const s = session();
  const identity = await s.call("open", s.file);
  assert.deepEqual(identity, { layout: 8, build: null, size: s.bytes.length, hash: onDisk(t, s.bytes).directoryHash() });
  const { stages } = await s.call("profile");
  assert.deepEqual(stages.map((row) => [row.stage, row.read?.calls]), [["locate", 2], ["directory", 1], ["hash", undefined]]);
  // The decompressor and the decoder are asked for at once, for whoever needs them.
  assert.deepEqual(s.loads.sort(), ["decoder", "inflater"]);
});

test("an index built in the session is the desktop app's, and its recordings play", async (t) => {
  const s = session();
  await s.call("open", s.file);
  const catalog = await s.call("index");
  assert.deepEqual(catalog, buildCatalog(onDisk(t, s.bytes)).catalog);
  assert.deepEqual([...new Set(s.progress)], ["scan", "dump", "catalog", "desktop_media"]);
  assert.deepEqual(await s.stages(),
    ["locate", "directory", "hash", "parse", "scan", "dump", "catalog", "desktop_media"]);
  assert.deepEqual((await s.call("profile")).notes.otherBanks, { banks: 1, read: 0, soughtFor: [] });

  const entry = catalog.entries["audio/123.wav"];
  const { wav, piece } = await s.call("piece", { path: "audio/123.wav", from: 4000, frames: 1000 });
  assert.deepEqual(Buffer.from(wav), wem.subarray(0, 16));
  assert.deepEqual(piece, { start: 4000, frames: 1000, total: 9 });
  assert.deepEqual(s.decoded.at(-1), {
    key: entry.offset + "|", size: wem.length, want: { path: "audio/123.wav", from: 4000, frames: 1000 }, encoded: false,
  });
  // A standalone Ogg track is handed over as it is, whole.
  assert.deepEqual(Buffer.from(await s.call("read", "sources/" + JUKEBOX)), jukebox.subarray(0, 16));
  assert.deepEqual([s.decoded.at(-1).want, s.decoded.at(-1).encoded], [null, true]);
});

test("a mounted index plays without the directory being parsed", async () => {
  const built = session();
  await built.call("open", built.file);
  const { entries } = await built.call("index");

  const s = session();
  await s.call("open", s.file);
  assert.equal(await s.call("mount", entries), undefined);
  assert.deepEqual(Buffer.from(await s.call("read", "audio/123.wav")), wem.subarray(0, 16));
  assert.deepEqual(await s.stages(), ["locate", "directory", "hash"]);
  await assert.rejects(s.call("read", "audio/9.wav"), { message: "Unknown recording" });
  await assert.rejects(s.call("piece", { path: "__proto__" }), { message: "Unknown recording" });
  await assert.rejects(s.call("nonsense", "audio/123.wav"), { message: "Unknown recording" });
});

test("an index made from another copy of the archive is adopted only if its recordings are there", async () => {
  const built = session();
  await built.call("open", built.file);
  const { entries } = await built.call("index");

  const s = session();
  await s.call("open", s.file);
  // One byte off, as offsets from some other archive would be.
  const shifted = Object.fromEntries(Object.entries(entries).map(([name, entry]) => [name, { ...entry, offset: entry.offset + 1 }]));
  assert.equal(await s.call("adopt", shifted), false);
  await assert.rejects(s.call("read", "audio/123.wav"), { message: "Unknown recording" });
  // Past the end of the file is no better.
  const beyond = { "audio/123.wav": { ...entries["audio/123.wav"], offset: s.bytes.length - 4 } };
  assert.equal(await s.call("adopt", beyond), false);
  // The index can still be built here: nothing was given up.
  assert.equal(await s.call("adopt", entries), true);
  assert.deepEqual(Buffer.from(await s.call("read", "audio/123.wav")), wem.subarray(0, 16));
  // Three looks, each one read of twelve bytes (the standalone track is not
  // looked at): no parse, no index.
  const { stages } = await s.call("profile");
  assert.deepEqual(stages.map((row) => row.stage), ["locate", "directory", "hash", "adopt", "adopt", "adopt"]);
  assert.deepEqual(stages.slice(3).map((row) => row.read.calls), [1, 1, 1]);
  assert.deepEqual((await s.call("index")).entries, entries, "even once the directory was let go");
});

test("a recording packed in the archive loads the decompressor before it is read", async () => {
  const packed = p4k([{ name: PATHS.wem(5), data: wem, zstd: true }]);
  const s = session(packed);
  await s.call("open", s.file);
  const header = 0, name = PATHS.wem(5).length;
  await s.call("mount", { "audio/5.wav": {
    offset: header + 30 + name, packed: zlib.zstdCompressSync(wem).length, size: wem.length, method: 100, encrypted: false,
  } });
  assert.deepEqual(Buffer.from(await s.call("read", "audio/5.wav")), wem.subarray(0, 16));
});

test("calls before an archive is open, and reads outside it, fail with a reason", async () => {
  const s = session();
  await assert.rejects(s.call("index"), { message: "No archive is open" });
  await assert.rejects(s.call("read", "audio/123.wav"), { message: "No archive is open" });
  assert.deepEqual(await s.call("profile"), { stages: [], notes: {} });
  // A file shorter than it says: the read comes back short.
  await assert.rejects(s.call("open", { size: s.bytes.length + 10, bytes: s.bytes }), { message: "Incomplete archive read" });
  await assert.rejects(s.call("open", { size: 10, bytes: Buffer.alloc(10) }), /Missing ZIP64 directory/);
});

test("an archive that fails to open leaves none open, whatever was open before", async () => {
  const s = session();
  await s.call("open", s.file);
  const { entries } = await s.call("index");
  await assert.rejects(s.call("open", { size: 10, bytes: Buffer.alloc(10) }), /Missing ZIP64 directory/);
  // Not the first archive's directory against the second file.
  await assert.rejects(s.call("index"), { message: "No archive is open" });
  await assert.rejects(s.call("read", "audio/123.wav"), { message: "No archive is open" });
  await assert.rejects(s.call("mount", entries), { message: "No archive is open" });
  // Opening again starts afresh: nothing is mounted until it is asked for.
  await s.call("open", s.file);
  await assert.rejects(s.call("read", "audio/123.wav"), { message: "Unknown recording" });
  assert.deepEqual((await s.call("index")).entries, entries);
});

test("adopting looks at recordings the indexer checked, not at standalone tracks it never read", async () => {
  const opened = async (files) => {
    const s = session(p4k(files));
    await s.call("open", s.file);
    return s;
  };
  // A jukebox track that is not Ogg at all still comes through the index.
  const odd = contents.map((file) => (file.name === JUKEBOX ? { ...file, data: Buffer.from("ID3 not an ogg file at all") } : file));
  const indexed = (await (await opened(odd)).call("index")).entries;
  assert.ok(indexed["sources/" + JUKEBOX]);
  assert.equal(await (await opened(odd)).call("adopt", indexed), true);
  // So does a recording whose header reads as RIFF only as ASCII, the way
  // the indexer reads a chunk's name.
  const masked = Buffer.from(wem);
  masked[0] |= 0x80;
  const high = contents.map((file) => (file.name === PATHS.wem(123) ? { ...file, data: masked } : file));
  const highEntries = (await (await opened(high)).call("index")).entries;
  assert.ok(highEntries["audio/123.wav"]);
  assert.equal(await (await opened(high)).call("adopt", highEntries), true);
});

// A helper that hashes on request, when the test lets it: `release()` lets
// the hash be made, `fail(message)` has it fail.
function helper() {
  const asked = [];
  let resolve, reject;
  const pending = new Promise((yes, no) => ([resolve, reject] = [yes, no]));
  return {
    asked,
    hashRange: (file, start, length) => {
      asked.push([start, length]);
      return pending.then(() => ({
        hash: createHash("sha256").update(file.bytes.subarray(start, start + length)).digest(),
        times: { read: 1, digest: 2 },
      }));
    },
    release: () => resolve(),
    fail: (message) => reject(Error(message)),
  };
}

test("with a helper, opening reads no directory here, and an index may be built while it hashes", async (t) => {
  const h = helper(),
    s = session(undefined, { hashRange: h.hashRange });
  const opening = s.call("open", s.file);
  // Asked before the hash is in: built from the directory read now.
  const catalog = await s.call("index");
  assert.deepEqual(catalog, buildCatalog(onDisk(t, s.bytes)).catalog);
  h.release();
  const identity = await opening;
  assert.deepEqual(identity, { layout: 8, build: null, size: s.bytes.length, hash: onDisk(t, s.bytes).directoryHash() });
  const { start, length } = onDisk(t, s.bytes).directory;
  assert.deepEqual(h.asked, [[start, length]]);
  const { stages, notes } = await s.call("profile");
  assert.deepEqual(stages.map((row) => [row.stage, row.read?.calls]).slice(0, 3), [["locate", 2], ["hash", undefined], ["parse", 1]]);
  assert.equal(notes.hash.bytes, length);
  assert.deepEqual([notes.hash.read, notes.hash.digest], [1, 2]);
  // And the recordings it found play.
  const { wav } = await s.call("piece", { path: "audio/123.wav", from: 0, frames: 10 });
  assert.deepEqual(Buffer.from(wav), wem.subarray(0, 16));
});

test("with no helper at hand, the directory is read once, and an index may be built while it is hashed here", async (t) => {
  let release;
  const reads = [],
    held = new Promise((resolve) => (release = resolve));
  const s = session(undefined, {
    reads,
    hashRange: () => null,
    digest: async (data) => (await held, createHash("sha256").update(data).digest()),
  });
  const opening = s.call("open", s.file);
  const catalog = await s.call("index");
  assert.deepEqual(catalog, buildCatalog(onDisk(t, s.bytes)).catalog);
  release();
  assert.equal((await opening).hash, onDisk(t, s.bytes).directoryHash());
  const { start, length } = onDisk(t, s.bytes).directory;
  assert.equal(reads.filter(([offset, n]) => offset === start && n === length).length, 1, "the directory read once");
});

test("with a helper, an archive whose hash fails is not left open", async () => {
  const h = helper(),
    s = session(undefined, { hashRange: h.hashRange });
  const opening = s.call("open", s.file);
  h.fail("Incomplete archive read");
  await assert.rejects(opening, /Incomplete archive read/);
  await assert.rejects(s.call("index"), /No archive is open/);
});

test("with a helper, a directory out of range fails as it did, before any hashing", async () => {
  const h = helper(),
    bytes = p4k(contents);
  // Bytes gone from before the directory: the end records say it lies
  // further on than it now does.
  const truncated = Buffer.concat([bytes.subarray(0, 100), bytes.subarray(5100)]);
  const plain = session(truncated),
    helped = session(truncated, { hashRange: h.hashRange });
  const failure = (call) => call.then(() => "opened", (error) => error.message);
  h.release();
  const expected = await failure(plain.call("open", plain.file));
  assert.notEqual(expected, "opened");
  assert.equal(await failure(helped.call("open", helped.file)), expected);
  assert.deepEqual(h.asked, []);
});
