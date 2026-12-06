import test from "node:test";
import assert from "node:assert/strict";
import { zstdCompressSync } from "node:zlib";
import { createCipheriv } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Archive, entryMetadata, unpack } from "../extractor/archive.js";
import { parseSoundbank } from "../extractor/soundbanks.js";
import { inspectWem, indexRecordings } from "../extractor/recordings.js";
import { scanBank } from "../extractor/bank.js";

function chunk(tag, payload) {
  const header = Buffer.alloc(8);
  header.write(tag);
  header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

test("encrypted P4K frames discard alignment padding before selecting embedded audio", () => {
  const raw = Buffer.from("0123456789".repeat(100)),
    frame = Buffer.concat([
      zstdCompressSync(raw.subarray(0, 25)),
      zstdCompressSync(raw.subarray(25)),
    ]);
  const padded = Buffer.alloc(Math.ceil(frame.length / 16) * 16);
  frame.copy(padded);
  const cipher = createCipheriv(
    "aes-128-cbc",
    Buffer.from("5e7a2002302eeb1a3bb617c30fde1e47", "hex"),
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

test("a Wwise state action retains both IDs used to resolve conditional branches", () => {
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
test("Wwise Vorbis headers yield sample-accurate duration and exclusive loop end", () => {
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

test("a recording made only of empty Vorbis packets is marked as silence", () => {
  assert.equal(inspectWem(vorbisHeader([1, 1, 1, 1])).silent, true);
  assert.equal(inspectWem(vorbisHeader([1, 1, 126, 1])).silent, false);
  const archive = {
    read: () => vorbisHeader([1, 1]),
    descriptor: () => ({ offset: 0, packed: 1, size: 1, method: 0 }),
  };
  const { media } = indexRecordings(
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

test("embedded audio retains its bank offset and exports only the selected recording", () => {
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
  const { media, entries, recordings } = indexRecordings(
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

test("a recording in an unsupported format is skipped without failing the index", () => {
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
  const { media, entries, recordings } = indexRecordings(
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

test("an embedded recording that runs past the bank's DATA chunk is skipped", () => {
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
  const { media, entries } = indexRecordings(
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

test("ZIP64 sizes and P4K encryption survive unrelated and reordered fields", () => {
  const dir = Buffer.alloc(46);
  dir.writeUInt32LE(0xffffffff, 24);
  dir.writeUInt32LE(23, 20);
  dir.writeUInt32LE(0xffffffff, 42);
  const sizes = Buffer.alloc(16);
  sizes.writeBigUInt64LE(44n);
  sizes.writeBigUInt64LE(0x100000002n, 8);
  function field(id, data, inclusive) {
    const header = Buffer.alloc(4);
    header.writeUInt16LE(id);
    header.writeUInt16LE(data.length + (inclusive ? 4 : 0), 2);
    return Buffer.concat([header, data]);
  }
  for (const cig of [true, false]) {
    const extra = Buffer.concat([
      field(123, Buffer.from("padding"), cig),
      ...(cig ? [field(0x5002, Buffer.from([1, 0]), true)] : []),
      field(1, sizes, cig),
    ]);
    assert.deepEqual(entryMetadata(dir, 0, extra), {
      header: 0x100000002,
      packed: 23,
      size: 44,
      encrypted: cig,
    });
    assert.throws(() => entryMetadata(dir, 0, extra.subarray(0, -1)));
  }
});

test("inspectWem handles odd-sized RIFF chunks and PCM recordings", () => {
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

test("the archive build reads a manifest without Data as unknown, like install identification", (t) => {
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
  assert.throws(() => archive.build, SyntaxError);
});
