import test from "node:test";
import assert from "node:assert/strict";
import { zstdCompressSync } from "node:zlib";
import { createCipheriv } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Archive, unpack } from "../extractor/archive.js";
import { parseSoundbank } from "../extractor/soundbanks.js";
import { inspectWem } from "../extractor/recordings.js";
import { indexRecordings } from "./helpers/steps.js";
import { scanBank, parseObject } from "../extractor/bank.js";
import { buildCatalog } from "./helpers/steps.js";
import { musicRecords } from "../extractor/datacore.js";
import { ENTRY_KEY } from "../extractor/archive-entry.js";

function chunk(tag, payload) {
  const header = Buffer.alloc(8);
  header.write(tag);
  header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

test("encrypted P4K frames discard alignment padding before selecting embedded audio", async () => {
  const raw = Buffer.from("0123456789".repeat(100)),
    frame = Buffer.concat([
      zstdCompressSync(raw.subarray(0, 25)),
      zstdCompressSync(raw.subarray(25)),
    ]);
  const padded = Buffer.alloc(Math.ceil(frame.length / 16) * 16);
  frame.copy(padded);
  const cipher = createCipheriv(
    "aes-128-cbc",
    Buffer.from(ENTRY_KEY, "hex"),
    Buffer.alloc(16),
  );
  cipher.setAutoPadding(false);
  const encrypted = Buffer.concat([cipher.update(padded), cipher.final()]);
  assert.deepEqual(
    unpack(encrypted, {
      encrypted: true,
      method: 100,
      size: raw.length,
      start: 19,
      length: 25,
    }),
    raw.subarray(19, 44),
  );
});

test("a Wwise state action retains both IDs used to resolve conditional branches", async () => {
  const payload = Buffer.alloc(21);
  payload.writeUInt32LE(42);
  payload.writeUInt16LE(0x1204, 4);
  payload.writeUInt32LE(99, 6);
  payload.writeUInt32LE(701, 13);
  payload.writeUInt32LE(702, 17);
  const header = Buffer.alloc(9);
  header.writeUInt32LE(1);
  header[4] = 3;
  header.writeUInt32LE(payload.length, 5);
  const result = parseSoundbank(
    "test.bnk",
    chunk("HIRC", Buffer.concat([header, payload])),
    true,
  );
  const nodes = result.objects;
  assert.equal(result.hierarchy.objects[0].length, payload.length);
  assert.deepEqual(nodes, [
    [
      "42",
      {
        bank: "test",
        type: "CAkActionSetState",
        action: { idExt: "99", ulStateGroupID: "701", ulTargetStateID: "702" },
      },
    ],
  ]);
});

function vorbisHeader(packets) {
  const fmt = Buffer.alloc(66);
  fmt.writeUInt16LE(65535);
  fmt.writeUInt16LE(2, 2);
  fmt.writeUInt32LE(48000, 4);
  fmt.writeUInt32LE(3 << 12, 20);
  fmt.writeUInt32LE(96000, 24);
  const smpl = Buffer.alloc(60);
  smpl.writeUInt32LE(1, 28);
  smpl.writeUInt32LE(1000, 44);
  smpl.writeUInt32LE(47999, 48);
  return chunk(
    "RIFF",
    Buffer.concat([
      Buffer.from("WAVE"),
      chunk("fmt ", fmt),
      chunk("smpl", smpl),
      ...(packets
        ? [
            chunk(
              "data",
              Buffer.concat(
                packets.map((size) => {
                  const packet = Buffer.alloc(2 + size, 7);
                  packet.writeUInt16LE(size);
                  return packet;
                }),
              ),
            ),
          ]
        : []),
    ]),
  );
}
test("Wwise Vorbis headers yield sample-accurate duration and exclusive loop end", async () => {
  assert.deepEqual(inspectWem(vorbisHeader()), {
    channels: 2,
    channelLayout: 3,
    samples: 96000,
    sampleRate: 48000,
    durationSeconds: 2,
    loopingInfo: { start: 1000, end: 48000 },
    silent: false,
  });
});

test("a recording made only of empty Vorbis packets is marked as silence", async () => {
  assert.equal(inspectWem(vorbisHeader([1, 1, 1, 1])).silent, true);
  assert.equal(inspectWem(vorbisHeader([1, 1, 126, 1])).silent, false);
  const archive = {
    read: () => vorbisHeader([1, 1]),
    descriptor: () => ({ offset: 0, packed: 1, size: 1, method: 0 }),
  };
  const { media } = await indexRecordings(
    archive,
    new Set(["7"]),
    {
      wem: new Map([["7", "filler.wem"]]),
      embedded: new Map(),
      standalone: [],
    },
    () => {},
  );
  assert.equal(media["7"].silent, true);
});

test("a recording with more than two channels is indexed with its speakers", async () => {
  // The fmt chunk's body starts 20 bytes in: its channel count at 2, its
  // channel configuration (the speaker mask from bit 12) at 20.
  const wide = Buffer.from(vorbisHeader([1, 126]));
  wide.writeUInt16LE(6, 20 + 2);
  wide.writeUInt32LE(0x60f << 12, 20 + 20);
  const files = { "wide.wem": wide, "stereo.wem": vorbisHeader([1, 126]) };
  const archive = {
    read: (file) => files[file],
    descriptor: () => ({ offset: 0, packed: 1, size: 1, method: 0 }),
  };
  const { media } = await indexRecordings(
    archive,
    new Set(["6", "2"]),
    { wem: new Map([["6", "wide.wem"], ["2", "stereo.wem"]]), embedded: new Map(), standalone: [] },
    () => {},
  );
  assert.equal(media["6"].channels, 6);
  assert.equal(media["6"].channelLayout, 0x60f, "5.1, for the fold to stereo");
  assert.equal("channelLayout" in media["2"], false, "a stereo recording needs none");
});

test("embedded audio retains its bank offset and exports only the selected recording", async () => {
  const wem = vorbisHeader();
  const bytes = Buffer.concat([Buffer.alloc(15), wem, Buffer.alloc(12)]);
  const entry = {
    offset: 77,
    packed: bytes.length,
    size: bytes.length,
    method: 0,
  };
  let reads = 0;
  const archive = {
    read: (file) => {
      reads++;
      assert.equal(file, "bank");
      return bytes;
    },
    descriptor: () => entry,
  };
  const source = {
    wem: new Map(),
    embedded: new Map([
      ["42", { file: "bank", start: 15, length: wem.length }],
      ["43", { file: "bank", start: 15, length: wem.length }],
    ]),
    standalone: [],
  };
  const writes = [];
  const { media, entries, recordings } = await indexRecordings(
    archive,
    new Set(["42", "43", "unresolved"]),
    source,
    () => {},
    { recording: (id, b) => writes.push([id, b]) },
  );
  assert.equal(reads, 1);
  assert.deepEqual(writes, [
    ["42", wem],
    ["43", wem],
  ]);
  assert.deepEqual(recordings.get("42").loopingInfo, {
    start: 1000,
    end: 48000,
  });
  assert.deepEqual(Object.keys(media), ["42", "43"]);
  assert.deepEqual(entries[media["42"].audio], {
    ...entry,
    start: 15,
    length: wem.length,
  });
});

test("a recording in an unsupported format is skipped without failing the index", async () => {
  const bad = vorbisHeader();
  bad.writeUInt16LE(2, 20);
  assert.throws(() => inspectWem(bad), /Unsupported Wwise recording format/);
  const files = { "good.wem": vorbisHeader(), "bad.wem": bad };
  const archive = {
    read: (file) => files[file],
    descriptor: (file) => ({ offset: 0, packed: 1, size: 1, method: 0, file }),
  };
  const progress = [],
    writes = [];
  const { media, entries, recordings } = await indexRecordings(
    archive,
    new Set(["1", "2"]),
    {
      wem: new Map([
        ["1", "good.wem"],
        ["2", "bad.wem"],
      ]),
      embedded: new Map(),
      standalone: [],
    },
    (p) => progress.push(p),
    { recording: (id) => writes.push(id) },
  );
  assert.deepEqual(Object.keys(media), ["1"]);
  assert.deepEqual(Object.keys(entries), ["audio/1.wav"]);
  assert.deepEqual([...recordings.keys()], ["1"]);
  assert.deepEqual(writes, ["1"]);
  assert.deepEqual(progress.at(-1), { step: "desktop_media", done: 2, total: 2 });
});

test("an embedded recording that runs past the bank's DATA chunk is skipped", async () => {
  const wem = vorbisHeader(),
    didx = Buffer.alloc(24);
  didx.writeUInt32LE(5);
  didx.writeUInt32LE(0, 4);
  didx.writeUInt32LE(wem.length, 8);
  didx.writeUInt32LE(6, 12);
  didx.writeUInt32LE(wem.length, 16);
  didx.writeUInt32LE(wem.length, 20);
  const bank = Buffer.concat([
    chunk("DIDX", didx),
    chunk("DATA", Buffer.concat([wem, wem.subarray(0, 40)])),
  ]);
  const embedded = new Map();
  scanBank(bank, {
    onMedia: (id, start, length) =>
      embedded.set(id, { file: "bank", start, length }),
  });
  assert.deepEqual([...embedded.keys()], ["5"]);
  embedded.set("6", { file: "bank", start: 8 + 24 + 8 + wem.length, length: wem.length });
  const { media, entries } = await indexRecordings(
    {
      read: () => bank,
      descriptor: () => ({ offset: 0, packed: bank.length, size: bank.length, method: 0 }),
    },
    new Set(["5", "6"]),
    { wem: new Map(), embedded, standalone: [] },
    () => {},
  );
  assert.deepEqual(Object.keys(media), ["5"]);
  assert.deepEqual(Object.keys(entries), ["audio/5.wav"]);
});

test("inspectWem handles odd-sized RIFF chunks and PCM recordings", async () => {
  const oddChunk = chunk("JUNK", Buffer.from("abc"));
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); // PCM
  fmt.writeUInt16LE(2, 2); // stereo
  fmt.writeUInt32LE(48000, 4);
  fmt.writeUInt16LE(4, 12); // blockAlign (2ch * 16-bit)
  fmt.writeUInt16LE(16, 14);
  const silentData = Buffer.alloc(48000 * 4);
  const audibleData = Buffer.alloc(48000 * 4);
  audibleData.writeInt16LE(1000, 0);
  const makeWav = (data) =>
    chunk(
      "RIFF",
      Buffer.concat([
        Buffer.from("WAVE"),
        oddChunk,
        Buffer.from([0]), // RIFF pad byte after 3-byte JUNK chunk
        chunk("fmt ", fmt),
        chunk("data", data),
      ]),
    );
  assert.deepEqual(inspectWem(makeWav(silentData)), {
    silent: true,
    sampleRate: 48000,
    channels: 2,
    samples: 48000,
    channelLayout: 0,
    loopingInfo: null,
    durationSeconds: 1,
  });
  assert.equal(inspectWem(makeWav(audibleData)).silent, false);
});

test("the archive build reads a manifest without Data as unknown, like install identification", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-build-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // An empty ZIP64 directory: record, locator, end of central directory.
  const record = Buffer.alloc(56),
    locator = Buffer.alloc(20),
    end = Buffer.alloc(22);
  record.writeUInt32LE(0x06064b50);
  record.writeBigUInt64LE(56n, 48);
  locator.writeUInt32LE(0x07064b50);
  end.writeUInt32LE(0x06054b50);
  fs.writeFileSync(path.join(dir, "Data.p4k"), Buffer.concat([record, locator, end]));
  const archive = new Archive(dir);
  t.after(() => archive.close());
  const manifest = path.join(dir, "build_manifest.id");
  assert.equal(archive.build, null);
  for (const [text, build] of [
    ['{"Data":{"Version":"4.2.0"}}', "4.2.0"],
    ['{"Data":{}}', null],
    ["{}", null],
  ]) {
    fs.writeFileSync(manifest, text);
    assert.equal(archive.build, build);
  }
  fs.writeFileSync(manifest, "not json");
  assert.equal(archive.build, null);
  archive.close();
  archive.close();
});

test("unpack rejects truncated encrypted Zstandard frames and out-of-bounds embedded slices", async () => {
  const encrypt = (plain) => {
    const padded = Buffer.alloc(Math.ceil(plain.length / 16) * 16);
    plain.copy(padded);
    const cipher = createCipheriv(
      "aes-128-cbc",
      Buffer.from(ENTRY_KEY, "hex"),
      Buffer.alloc(16),
    );
    cipher.setAutoPadding(false);
    return Buffer.concat([cipher.update(padded), cipher.final()]);
  };
  // Frame magic + descriptor claiming a 4-byte dictionary ID + 8-byte content size, truncated at 16 bytes.
  const truncated = Buffer.alloc(16);
  truncated.writeUInt32LE(0xfd2fb528, 0);
  truncated[4] = 0xc3 | 0x20; // single-segment + 8-byte FCS + 4-byte DID
  assert.throws(
    () => unpack(encrypt(truncated), { encrypted: true, method: 100, size: 10 }),
    /Truncated Zstandard frame/,
  );
  const raw = Buffer.from("abcdefghij");
  assert.throws(
    () => unpack(raw, { encrypted: false, method: 0, size: 10, start: 8, length: 5 }),
    /Invalid archive slice bounds/,
  );
  assert.throws(
    () => unpack(raw, { encrypted: false, method: 0, size: 10, start: -1, length: 2 }),
    /Invalid archive slice bounds/,
  );
});

test("scanBank rejects truncated chunks and HIRC objects without RangeError", async () => {
  assert.throws(() => scanBank(Buffer.from("BKHD")), /Invalid soundbank chunk/);
  assert.throws(
    () => scanBank(chunk("BKHD", Buffer.alloc(2)), { parseHierarchy: true }),
    /Invalid soundbank header/,
  );
  assert.throws(
    () => scanBank(chunk("HIRC", Buffer.alloc(2)), { onObject: () => {} }),
    /Invalid HIRC chunk/,
  );
  const badObj = Buffer.alloc(4 + 5 + 2);
  badObj.writeUInt32LE(1, 0);
  badObj[4] = 4;
  badObj.writeUInt32LE(2, 5);
  assert.throws(
    () => scanBank(chunk("HIRC", badObj), { onObject: () => {} }),
    /Invalid HIRC object size/,
  );
});

test("switchTree keeps early-terminating leaves with zero or out-of-range node IDs", async () => {
  // Minimal CAkMusicSwitchCntr (type 12) payload up to switchTree:
  // id(4) + music.skip(1) + base(31) + children(4) + AkMeterInfo(23) + pStingers(4) + pRules(4)
  const prefix = Buffer.alloc(4 + 1 + 31 + 4 + 23 + 4 + 4);
  prefix.writeUInt32LE(100, 0);
  // depth = 2 (two groups), 3 nodes total (root + 2 children at depth 1)
  const args = Buffer.alloc(1 + 4 + 8 + 2);
  args.writeUInt32LE(2, 1); // depth = 2
  args.writeUInt32LE(10, 5);
  args.writeUInt32LE(20, 9);
  const nodes = Buffer.alloc(3 * 12);
  // Node 0 (root): key=0, uIdx=1, uCount=2
  nodes.writeUInt32LE(0, 0);
  nodes.writeUInt16LE(1, 4);
  nodes.writeUInt16LE(2, 6);
  // Node 1 (depth 1 early leaf with audioNodeId = 0 -> i=0, c=0)
  nodes.writeUInt32LE(11, 12);
  nodes.writeUInt32LE(0, 16);
  // Node 2 (depth 1 early leaf with audioNodeId = (2 << 16) | 2 -> i+c=4 > maxNodes=3)
  nodes.writeUInt32LE(12, 24);
  nodes.writeUInt32LE((2 << 16) | 2, 28);
  const treeHdr = Buffer.alloc(5);
  treeHdr.writeUInt32LE(nodes.length, 0);
  const [, parsed] = parseObject(
    12,
    Buffer.concat([prefix, args, treeHdr, nodes]),
    "test",
  );
  const children = parsed.AkDecisionTree.pNodes.Node.pNodes.Node;
  assert.equal(parsed.bIsContinuePlayback, "0");
  assert.equal(children.length, 2);
  assert.equal(children[0].audioNodeId, "0");
  assert.equal(children[1].audioNodeId, String((2 << 16) | 2));
});

test("switchTree follows child indices when the leaf blocks are stored in reverse branch order", async () => {
  const prefix = Buffer.alloc(4 + 1 + 31 + 4 + 23 + 4 + 4);
  const args = Buffer.alloc(1 + 4 + 8 + 2);
  args.writeUInt8(1, 0); // continue to play on switch change
  args.writeUInt32LE(2, 1);
  args.writeUInt32LE(10, 5);
  args.writeUInt32LE(20, 9);
  const nodes = Buffer.alloc(5 * 12);
  function branch(index, key, first, count) {
    nodes.writeUInt32LE(key, index * 12);
    nodes.writeUInt16LE(first, index * 12 + 4);
    nodes.writeUInt16LE(count, index * 12 + 6);
  }
  branch(0, 0, 1, 2);
  branch(1, 11, 4, 1);
  branch(2, 12, 3, 1);
  nodes.writeUInt32LE(21, 3 * 12);
  nodes.writeUInt32LE(101, 3 * 12 + 4);
  nodes.writeUInt32LE(22, 4 * 12);
  nodes.writeUInt32LE(102, 4 * 12 + 4);
  const header = Buffer.alloc(5);
  header.writeUInt32LE(nodes.length);
  const [, parsed] = parseObject(12, Buffer.concat([prefix, args, header, nodes]), "test");
  const paths = parsed.AkDecisionTree.pNodes.Node.pNodes.Node.map(({ key, pNodes }) =>
    [key, pNodes.Node.key, pNodes.Node.audioNodeId]);
  assert.deepEqual(paths, [["11", "22", "102"], ["12", "21", "101"]]);
  assert.equal(parsed.bIsContinuePlayback, "1");
});

test("musicRecords falls through from 32-byte to 36-byte records when the first probe is out of bounds", async () => {
  // Build a minimal 36-byte-record DataCore with 1 struct, 0 props, 0 enums, 0 maps, 1 record.
  const header = Buffer.alloc(120);
  header.writeUInt32LE(1, 16); // ns = 1
  header.writeUInt32LE(1, 32); // nr = 1
  const struct = Buffer.alloc(16);
  struct.writeUInt32LE(0, 0); // name offset 0 into names
  struct.writeInt32LE(-1, 4); // parent = -1
  const record = Buffer.alloc(36);
  record.writeUInt32LE(0, 0); // name offset 0 ("Root")
  record.writeUInt32LE(0, 4); // source offset 0 ("")
  const values = Buffer.from([0]);
  const names = Buffer.from("Root\0");
  header.writeUInt32LE(values.length, 28 * 4);
  header.writeUInt32LE(names.length, 29 * 4);
  // On 32-byte pass, names points 4 bytes early into values+names with garbage/non-identifier;
  // make struct name offset point near end so 32-byte pass sees non-matching bytes and 36-byte pass succeeds.
  const dcb = Buffer.concat([header, struct, record, values, names]);
  assert.deepEqual(musicRecords(dcb), []);
  assert.throws(() => musicRecords(Buffer.alloc(16)), /Unsupported DataCore layout/);
});

function fixtureArchive(files) {
  return {
    files,
    read: (name) => files.get(name),
    descriptor: (name) => ({
      offset: 100, size: files.get(name).length, packed: files.get(name).length, method: 0,
    }),
  };
}

test("a relocated score keeps its cue and external recording while dialogue stays excluded", async () => {
  const event = Buffer.alloc(9);
  let hash = 2166136261;
  for (const byte of Buffer.from("play_theme")) hash = Math.imul(hash, 16777619) ^ byte;
  event.writeUInt32LE(hash >>> 0);
  event[4] = 1;
  event.writeUInt32LE(10, 5);
  const action = Buffer.alloc(13);
  action.writeUInt32LE(10);
  action.writeUInt16LE(0x0400, 4);
  action.writeUInt32LE(11, 6);
  const sound = Buffer.alloc(128);
  sound.writeUInt32LE(11);
  sound.writeUInt32LE(123, 9);
  const objects = [[4, event], [3, action], [2, sound]].map(([type, bytes]) => {
    const header = Buffer.alloc(5);
    header[0] = type;
    header.writeUInt32LE(bytes.length, 1);
    return Buffer.concat([header, bytes]);
  });
  const bank = chunk("HIRC", Buffer.concat([Buffer.from([3, 0, 0, 0]), ...objects]));
  for (const [xml, music, media, dialogue] of [
    ["Data/Libs/GameAudio/Music.xml", "Data/Sounds/wwise/MUS_Test.bnk", "Data/Sounds/wwise/Media/123.wem", "Data/Sounds/wwise/Dialogue.bnk"],
    ["Campaign/GameAudio/MUSIC.XML", "Campaign/Banks/mus_Test.BNK", "Campaign/Streams/123.WEM", "Campaign/Banks/Dialogue.BNK"],
  ]) {
    const archive = fixtureArchive(new Map([
      [xml, Buffer.from('<ATLConfig><ATLTrigger atl_name="Theme"><WwiseEvent wwise_name="Play_Theme"/></ATLTrigger></ATLConfig>')],
      [music, bank], [media, vorbisHeader()],
      [dialogue, chunk("BKHD", Buffer.from([200, 0, 0, 0]))],
    ]));
    const { catalog } = await buildCatalog(archive);
    assert.deepEqual(catalog.events.map(e => [e.name, e.directMedia]), [["Play_Theme", ["123"]]]);
    assert.deepEqual(catalog.entries[catalog.media["123"].audio], archive.descriptor(media));
  }
});

test("index diagnostics identify an incompatible bank and explain an empty library", async () => {
  const bank = chunk("BKHD", Buffer.from([200, 0, 0, 0]));
  await assert.rejects(async () => buildCatalog(fixtureArchive(new Map([["Campaign/Music.BNK", bank]]))),
    /Campaign\/Music\.BNK: Unsupported Wwise bank version 200/);
  await assert.rejects(async () => buildCatalog(fixtureArchive(new Map([
    ["Campaign/Dialogue.BNK", bank], ["Campaign/1.WEM", Buffer.alloc(0)],
  ]))), /Banks found: 1\. Banks matching music rules: 0\. External recordings: 1/);
});
