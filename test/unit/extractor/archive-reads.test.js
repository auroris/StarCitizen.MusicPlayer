import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { Archive, musicPath } from "../../../extractor/archive.ts";
import { HEADER_ROOM, RECORDING_HEAD, locateEntry } from "../../../extractor/archive-entry.ts";
import { buildCatalog } from "../../helpers/steps.js";
import { inspectWem } from "../../../extractor/recordings.ts";
import { indexRecordings } from "../../helpers/steps.js";
import { archiveSnapshot } from "../../../extractor/snapshot.ts";
import { musicFingerprint } from "../../../extractor/music-fingerprint.ts";
import { profiler, profileRows, staged } from "../../../extractor/profile.ts";
import { parseSnapshot } from "../../../src/catalog/index-snapshot.ts";
import { bank } from "../../helpers/bank-builder.js";
import { recording } from "../../helpers/fake-wem.js";
import { p4k } from "../../helpers/p4k-builder.js";
import { PATHS, memoryArchive, themeBank, triggers } from "../../helpers/music-archive.js";

// A folder holding a Data.p4k of `files`, opened. `reads` lists every read
// of the archive from then on, as [offset, length].
function install(t, files, { filter = musicPath, profile, folder = "LIVE" } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sc-p4k-")),
    dir = path.join(root, folder);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(dir);
  const bytes = p4k(files);
  fs.writeFileSync(path.join(dir, "Data.p4k"), bytes);
  const archive = new Archive(dir, filter, { profile });
  t.after(() => archive.close());
  const reads = [],
    readAt = archive.readAt;
  archive.readAt = (offset, length) => (reads.push([offset, length]), readAt(offset, length));
  return { dir, archive, reads, bytes };
}

const xml = Buffer.from("<a>" + "music ".repeat(400) + "</a>");
const stored = Buffer.from("soundbank bytes ".repeat(50));

test("an entry is read along with its local header, however it is packed", async (t) => {
  const files = [
    { name: "Data/Libs/GameAudio/a.xml", data: xml, zstd: true, encrypted: true },
    { name: "Data/Sounds/wwise/packed.bnk", data: stored, zstd: true },
    { name: "Data/Sounds/wwise/secret.bnk", data: stored, encrypted: true },
    // Stored as it is, its data pushed to a boundary as the game's archive does.
    { name: "Data/Sounds/wwise/aligned.bnk", data: stored, room: 4000 },
    { name: "Data/Sounds/wwise/empty.bnk", data: Buffer.alloc(0) },
  ];
  const { archive, reads } = install(t, files);
  assert.deepEqual([...archive.files.keys()], files.map((file) => file.name));
  for (const { name, data } of files) {
    reads.length = 0;
    assert.deepEqual(archive.read(name), data, name);
    assert.equal(reads.length, 1, name + " took one read");
  }
  const aligned = archive.files.get("Data/Sounds/wwise/aligned.bnk");
  assert.deepEqual(archive.descriptor("Data/Sounds/wwise/aligned.bnk"), {
    offset: aligned.header + 30 + "Data/Sounds/wwise/aligned.bnk".length + 4000,
    packed: stored.length, size: stored.length, method: 0, encrypted: false,
  });
});

test("an entry whose data starts beyond the room allowed for its header takes a second read", async (t) => {
  const { archive, reads } = install(t, [
    { name: "Data/Sounds/wwise/far.bnk", data: stored, room: HEADER_ROOM + 100 },
    { name: "Data/Sounds/wwise/last.bnk", data: stored },
  ]);
  assert.deepEqual(archive.read("Data/Sounds/wwise/far.bnk"), stored);
  const header = archive.files.get("Data/Sounds/wwise/far.bnk").header;
  assert.deepEqual(reads, [
    [header, 30 + HEADER_ROOM + stored.length],
    [header + 30 + "Data/Sounds/wwise/far.bnk".length + HEADER_ROOM + 100, stored.length],
  ]);
  // The last entry's read stops where the archive does.
  reads.length = 0;
  assert.deepEqual(archive.read("Data/Sounds/wwise/last.bnk"), stored);
  assert.equal(reads.length, 1);
});

test("bytes read along with a local header are handed out only for whole ranges inside them", async (t) => {
  const { archive, reads } = install(t, [{ name: "Data/Sounds/wwise/a.bnk", data: stored, room: 40 }]);
  const entry = archive.files.get("Data/Sounds/wwise/a.bnk");
  const { descriptor, readAt } = locateEntry(entry, archive.size, archive.readAt, 200);
  assert.deepEqual(reads, [[entry.header, 230]]);
  const { offset } = descriptor;
  // Inside what was read: no further read.
  assert.deepEqual(readAt(offset, 100), stored.subarray(0, 100));
  assert.deepEqual(readAt(entry.header + 229, 1).length, 1);
  assert.deepEqual(readAt(offset, 0).length, 0);
  assert.equal(reads.length, 1);
  // Reaching past it, before it, or not whole bytes: the archive answers.
  assert.deepEqual(readAt(offset, stored.length), stored);
  assert.deepEqual(readAt(entry.header + 229, 2).length, 2);
  assert.equal(reads.length, 3);
  // Node's own reader refuses a fraction of a byte, as the web player's does.
  assert.throws(() => readAt(offset + 0.5, 4));
  assert.throws(() => readAt(offset, 4.5));
  assert.equal(reads.length, 5, "both were put to the archive");
});

test("a recording is indexed from one read of its head, or two when its audio starts far in", async (t) => {
  // 100,000 packets: a megabyte of audio behind a 200 KB seek table.
  const long = recording({ packets: 100000 }),
    short = recording();
  assert.ok(long.length > 1200000);
  const { archive, reads } = install(t, [
    { name: PATHS.wem(1), data: long, room: 3000 },
    { name: PATHS.wem(2), data: short, room: 4090 },
  ]);
  const expected = Object.fromEntries([[1, long], [2, short]].map(([id, bytes]) => {
    const { channels, sampleRate, durationSeconds, loopingInfo } = inspectWem(bytes);
    return [id, { audio: "audio/" + id + ".wav", channels, sampleRate, durationSeconds, loopingInfo }];
  }));
  const descriptors = { 1: archive.descriptor(PATHS.wem(1)), 2: archive.descriptor(PATHS.wem(2)) };
  reads.length = 0;
  const { media, entries } = await indexRecordings(
    archive,
    new Set(["1", "2"]),
    { wem: new Map([["1", PATHS.wem(1)], ["2", PATHS.wem(2)]]), embedded: new Map(), standalone: [] },
    () => {},
  );
  assert.deepEqual(media, expected);
  assert.deepEqual(entries, { "audio/1.wav": descriptors[1], "audio/2.wav": descriptors[2] });
  // The heads are read ahead, both at once; as it goes, only the long one's
  // first packet's length is read.
  assert.equal(reads.length, 1);
  const read = reads.reduce((sum, [, length]) => sum + length, 0);
  assert.ok(read <= 2 * (30 + HEADER_ROOM + RECORDING_HEAD) + 4096, read + " bytes read of " + (long.length + short.length));
});

test("an archive that stops answering fails the index; a recording that is not one is only skipped", async (t) => {
  const long = recording({ packets: 100000 });
  const { archive } = install(t, [
    { name: PATHS.wem(1), data: long },
    { name: PATHS.wem(2), data: Buffer.from("not a recording at all") },
    { name: PATHS.wem(3), data: Buffer.alloc(0) },
    { name: PATHS.wem(4), data: recording() },
  ]);
  const ids = ["1", "2", "3", "4"];
  const sources = { wem: new Map(ids.map((id) => [id, PATHS.wem(id)])), embedded: new Map(), standalone: [] };
  const { media, skipped } = await indexRecordings(archive, new Set(ids), sources, () => {});
  assert.deepEqual(Object.keys(media), ["1", "4"]);
  assert.deepEqual(skipped.map(({ reason, count, first }) => [reason, count, first]),
    [["Unsupported recording header", 2, "2"]]);

  // The long recording's first packet lies beyond its head, read ahead: a
  // read as it goes, which the archive (changed under the index, say) no
  // longer answers.
  const readAt = archive.readAt;
  let reads = 0;
  archive.readAt = (offset, length) => {
    if (++reads === 1) throw Error("The archive changed while it was read");
    return readAt(offset, length);
  };
  await assert.rejects(async () => indexRecordings(archive, new Set(ids), sources, () => {}), /The archive changed while it was read/);
});

const DIALOGUE = "Data/Sounds/wwise/Dialogue.bnk";

test("an index through the archive is the index of the same files read whole", async (t) => {
  const wem = recording({ packets: 3000 });
  const music = themeBank([{ media: 123, stream: 2 }]);
  const files = {
    [PATHS.xml]: triggers,
    [PATHS.bank]: music,
    [PATHS.wem(123)]: wem,
    [DIALOGUE]: bank({ media: [[9, Buffer.alloc(64)]] }),
  };
  const profile = profiler();
  const { archive } = install(t, [
    { name: PATHS.xml, data: triggers, zstd: true, encrypted: true },
    { name: PATHS.bank, data: music, zstd: true },
    { name: PATHS.wem(123), data: wem, room: 2000 },
    { name: DIALOGUE, data: files[DIALOGUE], room: 500 },
    { name: "Data/Objects/ship.xml", data: Buffer.from("<ship/>"), zstd: true },
  ], { profile });
  const { catalog } = await buildCatalog(archive, { report: staged(profile), note: profile.note });
  profile.stage();
  const { entries, ...rest } = catalog,
    { entries: wholeEntries, ...wholeRest } = (await buildCatalog(memoryArchive(files))).catalog;
  assert.deepEqual(rest, wholeRest);
  assert.deepEqual(Object.keys(entries), Object.keys(wholeEntries));
  assert.deepEqual(entries["audio/123.wav"], archive.descriptor(PATHS.wem(123)));

  // Nothing sent it through the game's other banks, and the profile says so.
  const report = profile.report();
  assert.deepEqual(report.notes.otherBanks, { banks: 1, read: 0, soughtFor: [] });
  const { xmlMs, ...counts } = report.notes.index;
  assert.deepEqual(counts, { xmlRead: 1, xmlParsed: 1, banks: 2, musicBanks: 1, recordings: 1, externalRecordings: 1 });
  assert.deepEqual(Object.keys(xmlMs), ["read", "test", "parse", "walk"]);
  assert.deepEqual(report.stages.map((row) => row.stage),
    ["locate", "directory", "parse", "scan", "dump", "catalog", "desktop_media"]);
  const rows = Object.fromEntries(profileRows(report).map((row) => [row.stage, row]));
  assert.equal(rows.locate.reads, 1, "the tail, which holds the ZIP64 end record too");
  assert.equal(rows.directory.reads, 1);
  assert.equal(rows.scan.reads, 1, "the trigger file, header and all");
  assert.equal(rows.scan.decrypts, 1);
  assert.equal(rows.scan.inflates, 1);
  assert.equal(rows.dump.reads, 1, "the music bank alone");
  assert.equal(rows.desktop_media.reads, 1, "the recording's head");
  assert.ok(rows.desktop_media["read MB"] < 0.1);
});

test("game audio files that lie together in the archive are read in one read, apart in one each", async (t) => {
  const audio = Array.from({ length: 40 }, (_, i) => ({
    name: `Data/Libs/GameAudio/SC_Ship_${String(i).padStart(2, "0")}.xml`, zstd: i % 3 !== 0, encrypted: i % 2 === 0,
    data: Buffer.from(`<ATLConfig><ATLTrigger atl_name="Play_Music_${i}"><WwiseEvent wwise_name="Play_Music_${i}"/></ATLTrigger>` +
      `<WwiseSwitch wwise_name="Deck_${i}"/></ATLConfig>`),
  }));
  const rest = [
    { name: PATHS.xml, data: triggers, zstd: true },
    { name: PATHS.bank, data: themeBank([{ media: 123, stream: 2 }]), zstd: true },
    { name: PATHS.wem(123), data: recording(), room: 2000 },
  ];
  // 100 KB of something else after each file is further than a read reaches across.
  const filler = (i) => ({ name: `Data/Objects/part_${i}.cgf`, data: Buffer.alloc(100 * 1024, 1) });
  const index = async (files) => {
    const profile = profiler();
    const { archive } = install(t, files, { profile });
    const { catalog } = await buildCatalog(archive, { report: staged(profile), note: profile.note });
    profile.stage();
    const rows = Object.fromEntries(profileRows(profile.report()).map((row) => [row.stage, row]));
    return { catalog, scan: rows.scan, notes: profile.report().notes };
  };
  const together = await index([...audio, ...rest]),
    apart = await index([...audio.flatMap((file, i) => [file, filler(i)]), ...rest]);
  assert.equal(together.notes.index.xmlRead, 41);
  assert.equal(together.scan.reads, 1);
  assert.equal(apart.scan.reads, 41);
  // Read together or apart, packed, encrypted or neither, they say the same.
  assert.equal(together.scan.inflates, apart.scan.inflates);
  assert.equal(together.scan.decrypts, apart.scan.decrypts);
  const facts = ({ events, objects, segments, media, gameSync }) => ({ events, objects, segments, media, gameSync });
  assert.deepEqual(facts(together.catalog), facts(apart.catalog));
  assert.equal(together.catalog.events.length, 41);
  assert.equal(Object.keys(together.catalog.gameSync.names).length, 40);
  const whole = (await buildCatalog(memoryArchive(Object.fromEntries([...audio, ...rest].map((file) => [file.name, file.data]))))).catalog;
  assert.deepEqual(facts(together.catalog), facts(whole));
});

test("a recording a packed bank holds is indexed as a slice of that bank", async (t) => {
  const held = recording({ packets: 40 });
  const music = themeBank([{ media: 124, stream: 0 }], [[124, held]]);
  const files = { [PATHS.xml]: triggers, [PATHS.bank]: music, [DIALOGUE]: bank() };
  const { archive } = install(t, [
    { name: PATHS.xml, data: triggers },
    { name: PATHS.bank, data: music, zstd: true, encrypted: true },
    { name: DIALOGUE, data: files[DIALOGUE] },
  ]);
  const notes = {};
  const { catalog } = await buildCatalog(archive, { note: (name, value) => (notes[name] = value) });
  const whole = (await buildCatalog(memoryArchive(files))).catalog;
  assert.deepEqual(catalog.media, whole.media);
  const entry = catalog.entries["audio/124.wav"],
    { start, length } = whole.entries["audio/124.wav"];
  assert.deepEqual(entry, { ...archive.descriptor(PATHS.bank), start, length });
  assert.deepEqual([entry.method, entry.encrypted], [100, true]);
  assert.deepEqual(archive.read(PATHS.bank).subarray(start, start + length), held);
  // No file has it, and a bank may: the other banks were read for it too.
  assert.deepEqual(notes.otherBanks, { banks: 1, read: 1, soughtFor: [124] });
});

test("a snapshot of an install names its archive as the desktop app does, and reads back as an index", async (t) => {
  const wem = recording();
  const { dir, archive, bytes } = install(t, [
    { name: PATHS.xml, data: triggers, zstd: true },
    { name: PATHS.bank, data: themeBank([{ media: 123, stream: 2 }]) },
    { name: PATHS.wem(123), data: wem },
  ], { folder: "ptu" });
  const { catalog } = await buildCatalog(archive);
  // The central directory lies between the last entry and the ZIP64 record.
  const end = bytes.length - 22 - 20 - 56,
    start = Number(bytes.readBigUInt64LE(end + 48));
  // It is known by its size, the count of its files and its directory's
  // length, and checked by its music.
  const music = await musicFingerprint(catalog.entries, (offset, length) => bytes.subarray(offset, offset + length),
    (data) => createHash("sha256").update(data).digest());
  assert.deepEqual(await archiveSnapshot(archive, catalog), {
    format: "sc-music-index", version: 2,
    archive: { layout: 11, build: null, size: bytes.length, files: 3, directorySize: end - start, music },
    channel: "PTU",
    catalog,
  });
  fs.writeFileSync(path.join(dir, "build_manifest.id"), '{"Data":{"Version":"5.1.0","BuildId":"guid-1"}}');
  const named = await archiveSnapshot(archive, (await buildCatalog(archive)).catalog);
  assert.equal(named.archive.build, "guid-1");
  assert.equal(named.catalog.build, "5.1.0");
  // What the players import and the web player publishes.
  const read = parseSnapshot(JSON.stringify(named));
  assert.deepEqual(read.archive, named.archive);
  assert.equal(read.catalog.entries["audio/123.wav"].offset + wem.length <= bytes.length, true);
});
