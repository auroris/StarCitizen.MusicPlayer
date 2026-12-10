// Cutting a Wwise Vorbis recording into pieces (src/audio/wem-pieces.ts) and
// reading a recording part by part (recordingReader), on a made-up recording:
// its packets are not audio, so the decoder here is a stand-in that returns
// as many frames as the piece's header asks for.
import test from "node:test";
import assert from "node:assert/strict";
import { cutWav, decodePiece, layoutMemo, pieceSpan, pieceWem, vorbisLayout } from "../../../src/audio/wem-pieces.ts";
import { recordingReader } from "../../../extractor/archive-entry.ts";
import { workerRpc } from "../../../extractor/worker-rpc.ts";
import { EventEmitter } from "node:events";
import { chunk, recording } from "../../helpers/fake-wem.js";
import { wavBytes } from "../../helpers/fake-audio.js";

const reader = (bytes, reads = []) => ({
  size: bytes.length,
  read: (start, length) => (reads.push([start, length]), bytes.subarray(start, start + length)),
});

// A stereo 16-bit WAV of `frames` frames; frame n holds the samples n, -n.
function wav(frames) {
  const data = Buffer.alloc(frames * 4);
  for (let n = 0; n < frames; n++) {
    data.writeInt16LE(n % 30000, n * 4);
    data.writeInt16LE(-(n % 30000), n * 4 + 2);
  }
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(2, 2);
  fmt.writeUInt32LE(48000, 4);
  fmt.writeUInt32LE(192000, 8);
  fmt.writeUInt16LE(4, 12);
  fmt.writeUInt16LE(16, 14);
  const body = Buffer.concat([chunk("fmt ", fmt), chunk("data", data)]);
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length + 4, 4);
  head.write("WAVE", 8, "latin1");
  return new Uint8Array(Buffer.concat([head, body]));
}
// Stands in for vgmstream: the frames the piece's header asks for.
const decode = async (wem) => wav(Buffer.from(wem).readUInt32LE(20 + 24));

test("the layout lists where each seek point's frames and bytes are", async () => {
  const bytes = recording(),
    layout = await vorbisLayout(reader(bytes).read, bytes.length);
  const audio = bytes.indexOf(Buffer.alloc(8, 1)) - 2;
  assert.deepEqual([layout.channels, layout.rate, layout.frames], [2, 48000, 11700]);
  assert.deepEqual([...layout.at], [0, 2000, 4000, 6000, 8000, 10000]);
  assert.deepEqual([...layout.bytes], [0, 20, 40, 60, 80, 100].map((n) => audio + n), "counted on from where the table ends");
  assert.equal(layout.end, bytes.length);
  assert.equal(Buffer.from(layout.setup).toString("latin1", 2), "SETU");
  // A web server's file answers later, and its length may not be known.
  const later = await vorbisLayout(async (start, length) => bytes.subarray(start, start + length));
  assert.deepEqual([...later.bytes], [...layout.bytes]);
  assert.equal(later.end, bytes.length);
});

test("a long seek table is read with a second read; other chunks are stepped over", async () => {
  const bytes = recording({ packets: 40000, extra: [chunk("akd ", Buffer.alloc(15, 7))] }),
    reads = [],
    layout = await vorbisLayout(reader(bytes, reads).read, bytes.length);
  assert.equal(reads.length, 2);
  assert.equal(reads[0][1], 64 * 1024);
  assert.equal(layout.at.length, 20000);
  assert.equal(layout.at.at(-1), 39998000);
});

test("what cannot be cut has no layout", async () => {
  const none = async (bytes) => assert.equal(await vorbisLayout(reader(bytes).read, bytes.length), null);
  await none(Buffer.from("OggS not a recording at all"));
  const pcm = recording();
  pcm.writeUInt16LE(1, 20);
  await none(pcm);
  const bare = recording();
  bare.writeUInt32LE(0, 20 + 40); // no seek table
  await none(bare);
  await none(recording().subarray(0, 40));
  // A seek table the server cuts short.
  const long = recording({ packets: 40000 });
  assert.equal(await vorbisLayout(async (start, length) => long.subarray(start, Math.min(start + length, 70000))), null);
});

test("a piece's span starts on the seek point before it and takes the packet after its end", async () => {
  const bytes = recording(),
    layout = await vorbisLayout(reader(bytes).read, bytes.length),
    [audio] = layout.bytes;
  assert.deepEqual(pieceSpan(layout, 0, 3000), { first: 0, skip: 0, frames: 3000, start: audio, stop: audio + 60 });
  assert.deepEqual(pieceSpan(layout, 4500, 1500), { first: 4000, skip: 500, frames: 1500, start: audio + 40, stop: audio + 80 }, "ending on a seek point still needs that point's packet");
  assert.deepEqual(pieceSpan(layout, 4000, 100), { first: 4000, skip: 0, frames: 100, start: audio + 40, stop: audio + 80 });
  assert.deepEqual(pieceSpan(layout, 9000, 99999), { first: 8000, skip: 1000, frames: 2700, start: audio + 80, stop: bytes.length }, "kept inside the recording");
  assert.equal(pieceSpan(layout, 50000, 10).frames, 0);
  assert.equal(pieceSpan(layout, -5, 10).first, 0);
});

test("a piece's recording carries the codebooks and its own packets, and asks for its frames", async () => {
  const bytes = recording(),
    layout = await vorbisLayout(reader(bytes).read, bytes.length);
  const wem = Buffer.from(pieceWem(layout, Buffer.from("PACKETS"), 1234));
  assert.equal(wem.toString("latin1", 0, 4), "RIFF");
  assert.equal(wem.readUInt32LE(4), wem.length - 8);
  assert.equal(wem.readUInt32LE(20 + 24), 1234);
  assert.equal(wem.readUInt32LE(20 + 40), 0, "no seek table");
  assert.equal(wem.readUInt32LE(20 + 44), 6, "audio after the codebooks");
  assert.equal(wem.toString("latin1", 20 + 66 + 8), "\x04\x00SETUPACKETS");
  // Without a seek table it is not itself cut again.
  assert.equal(await vorbisLayout(reader(wem).read, wem.length), null);
  assert.equal(Buffer.from(layout.fmt).readUInt32LE(24), 11700, "the layout's own header is left alone");
});

test("cutWav keeps the frames asked for and says so in its header", () => {
  const out = Buffer.from(cutWav(wav(100), 10, 5));
  assert.equal(out.length, 44 + 20);
  assert.equal(out.readUInt32LE(40), 20);
  assert.equal(out.readUInt16LE(22), 2);
  assert.equal(out.readUInt32LE(24), 48000);
  assert.deepEqual([0, 1, 2, 3, 4].map((n) => out.readInt16LE(44 + n * 4)), [10, 11, 12, 13, 14]);
  assert.throws(() => cutWav(wav(10), 8, 5), /incomplete/);
  assert.throws(() => cutWav(new Uint8Array(64), 0, 1), /not a WAV/);
});

test("decodePiece reads only the piece's bytes and returns exactly its frames", async () => {
  const bytes = recording(),
    reads = [],
    source = reader(bytes, reads),
    layout = await vorbisLayout(source.read, source.size);
  reads.length = 0;
  const { wav: out, piece } = await decodePiece(source, 4500, 1500, decode, layout);
  assert.deepEqual(piece, { start: 4500, frames: 1500, total: 11700 });
  assert.deepEqual(reads, [[layout.bytes[2], 40]], "one read, of the packets alone");
  const data = Buffer.from(out);
  assert.equal(data.readUInt32LE(40), 1500 * 4);
  assert.equal(data.readInt16LE(44), 500, "the frames before the piece are cut away");
  reads.length = 0;
  const empty = await decodePiece(source, layout.frames, 32, () => assert.fail("decoded past EOF"), layout);
  assert.equal(empty.piece.frames, 0);
  assert.equal(Buffer.from(empty.wav).readUInt32LE(40), 0);
  assert.deepEqual(reads, []);
  assert.equal(await decodePiece(reader(Buffer.from("not a recording")), 0, 10, decode), null);
});

test("a piece of a recording for speakers says in its WAV which speakers, as vgmstream's does not", async () => {
  const bytes = recording();
  // 5.1, its AkChannelConfig: six channels of type 1 (speakers), mask 0x60F.
  bytes.writeUInt16LE(6, 20 + 2);
  bytes.writeUInt32LE(((0x60f << 12) | (1 << 8) | 6) >>> 0, 20 + 20);
  const layout = await vorbisLayout(reader(bytes).read, bytes.length);
  assert.deepEqual([layout.channels, layout.mask], [6, 0x60f]);
  const six = async (wem) => new Uint8Array(wavBytes(Array.from({ length: Buffer.from(wem).readUInt32LE(20 + 24) * 6 }, (_, k) => k), 6));
  const { wav: out } = await decodePiece(reader(bytes), 4500, 10, six, layout);
  const w = Buffer.from(out);
  assert.equal(w.readUInt32LE(4), w.length - 8);
  assert.equal(w.readUInt32LE(16), 40, "an extensible format");
  assert.deepEqual([w.readUInt16LE(20), w.readUInt16LE(22), w.readUInt32LE(24), w.readUInt16LE(32), w.readUInt16LE(34)], [0xfffe, 6, 48000, 12, 16]);
  assert.deepEqual([w.readUInt16LE(36), w.readUInt16LE(38), w.readUInt32LE(40)], [22, 16, 0x60f]);
  assert.equal(w.toString("hex", 44, 60), "0100000000001000800000aa00389b71", "of PCM");
  assert.equal(w.toString("latin1", 60, 64), "data");
  assert.equal(w.readUInt32LE(64), 10 * 12);
  assert.equal(w.readInt16LE(68), 500 * 6, "the frames before the piece are cut away");
  // Not for speakers (anonymous, ambisonic): no mask, and a plain WAV.
  bytes.writeUInt32LE(((0x60f << 12) | (2 << 8) | 6) >>> 0, 20 + 20);
  const ambisonic = await vorbisLayout(reader(bytes).read, bytes.length);
  assert.equal(ambisonic.mask, 0);
  assert.equal(Buffer.from((await decodePiece(reader(bytes), 4500, 10, six, ambisonic)).wav).readUInt32LE(16), 16);
  // Stereo stays a plain WAV, mask or not.
  assert.equal(Buffer.from(cutWav(wav(100), 10, 5, 0x3)).readUInt32LE(16), 16);
});

test("layouts are remembered per recording, the oldest forgotten", async () => {
  const bytes = recording(),
    reads = [],
    source = reader(bytes, reads),
    layoutOf = layoutMemo(2);
  const first = layoutOf("a", source);
  assert.equal(layoutOf("a", source), first, "asked twice at once, read once");
  assert.deepEqual([...(await first).at], [0, 2000, 4000, 6000, 8000, 10000]);
  assert.equal(reads.length, 1);
  assert.equal(await layoutOf("none", reader(Buffer.from("x"))), null);
  layoutOf("c", source);
  assert.notEqual(layoutOf("a", source), first, "read again once two others came after it");
  // A read that fails is not remembered.
  let fails = 0;
  const broken = { size: 100, read: async () => (fails++, Promise.reject(Error("offline"))) };
  await assert.rejects(layoutOf("b", broken), /offline/);
  await assert.rejects(layoutOf("b", broken), /offline/);
  assert.equal(fails, 2);
});

test("a layout in use is kept, however long ago it was first read", async () => {
  const bytes = recording(),
    reads = [],
    source = reader(bytes, reads),
    layoutOf = layoutMemo(2);
  const a = layoutOf("a", source);
  layoutOf("b", source);
  assert.equal(layoutOf("a", source), a, "a piece of a, after b");
  layoutOf("c", source); // b, used least lately, goes
  assert.equal(layoutOf("a", source), a, "a stays: it was used after b");
  await a;
  assert.equal(reads.length, 3, "a, b and c each read once");
  const b = layoutOf("b", source);
  await b;
  assert.equal(reads.length, 4, "b read again");
});

// ── Reading a recording part by part ─────────────────────────────────────
test("a recording the archive stores as it is is read in place, part by part", () => {
  const archive = Buffer.from("....HEADER:0123456789:TRAILER"),
    reads = [];
  const readAt = (offset, length) => (reads.push([offset, length]), archive.subarray(offset, offset + length));
  const unpack = () => assert.fail("unpacked");
  const whole = recordingReader({ offset: 11, packed: 10, size: 10, method: 0 }, archive.length, readAt, unpack);
  assert.equal(whole.size, 10);
  assert.equal(whole.read(2, 3).toString(), "234");
  assert.deepEqual(reads, [[13, 3]]);
  // One recording inside a larger stored entry (a soundbank's).
  const inner = recordingReader({ offset: 11, packed: 10, size: 10, method: 0, start: 4, length: 5 }, archive.length, readAt, unpack);
  assert.equal(inner.size, 5);
  assert.equal(inner.read(0, 5).toString(), "45678");
  assert.throws(() => inner.read(3, 3), /Invalid recording range/);
  assert.throws(() => whole.read(-1, 2), /Invalid recording range/);
  assert.throws(() => recordingReader({ offset: 25, packed: 10, size: 10, method: 0 }, archive.length, readAt, unpack), /Invalid archive offset/);
  assert.throws(() => recordingReader({ offset: 11, packed: 10, size: 10, method: 0, start: 8, length: 5 }, archive.length, readAt, unpack), /Invalid recording range/);
  assert.throws(() => recordingReader({ offset: 11, packed: 5, size: 10, method: 0 }, archive.length, readAt, unpack), /Incomplete archive entry/);
});

test("a packed or encrypted recording is unpacked whole, once, on first use", () => {
  let unpacked = 0;
  const readAt = (offset, length) => Buffer.alloc(length, 1);
  const unpack = (bytes, entry) => (unpacked++, Buffer.from("unpacked " + entry.method));
  for (const entry of [{ offset: 0, packed: 4, size: 10, method: 100 }, { offset: 0, packed: 4, size: 10, method: 0, encrypted: true }]) {
    const r = recordingReader(entry, 100, readAt, unpack);
    unpacked = 0;
    assert.equal(r.read(0, 8).toString(), "unpacked");
    assert.equal(r.size, 9 + String(entry.method).length);
    assert.equal(unpacked, 1);
  }
});

// ── The worker's side ────────────────────────────────────────────────────
test("a reply that names its piece resolves the request with both", async () => {
  const port = new EventEmitter();
  port.postMessage = () => {};
  const rpc = workerRpc(port);
  const piece = rpc.request({}),
    whole = rpc.request({});
  port.emit("message", { id: 1, wav: "bytes", piece: { start: 0, frames: 1, total: 2 } });
  port.emit("message", { id: 2, wav: "all" });
  assert.deepEqual(await piece, { wav: "bytes", piece: { start: 0, frames: 1, total: 2 } });
  assert.equal(await whole, "all");
});
