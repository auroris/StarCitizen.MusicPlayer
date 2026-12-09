import test from "node:test";
import assert from "node:assert/strict";
import { fetchPiece, pieceSource, readPiece, setPieceReader } from "../../../src/audio/recording-source.ts";
import { Recordings } from "../../../src/audio/recordings.ts";
import { cutWav } from "../../../src/audio/wem-pieces.ts";
import { blank, wavBytes } from "../../helpers/fake-audio.js";

test("fetchPiece asks the data route for frames and reads where they are from the answer", async (t) => {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    asked.push([url, options.signal]);
    const cut = !url.includes("whole");
    return {
      ok: !url.includes("gone"),
      headers: new Headers(cut ? { "X-Audio-Piece": "240000 240000 1000000" } : {}),
      arrayBuffer: async () => new ArrayBuffer(cut ? 8 : 99),
    };
  });
  const signal = new AbortController().signal;
  const piece = await fetchPiece("audio/7.wav", 240000, 240000, signal);
  assert.deepEqual(asked[0], ["/data/audio/7.wav?from=240000&frames=240000", signal]);
  assert.deepEqual(piece.piece, { start: 240000, frames: 240000, total: 1000000 });
  assert.equal(piece.bytes.byteLength, 8);
  const whole = await fetchPiece("whole.ogg", 0, 240000);
  assert.equal(whole.piece, undefined, "no piece named: the whole recording");
  assert.equal(whole.bytes.byteLength, 99);
  await assert.rejects(fetchPiece("gone.wav", 0, 1), /Missing audio: gone\.wav/);
});

test("without a source that cuts, a piece is the whole recording", async (t) => {
  t.after(() => setPieceReader(null));
  t.mock.method(globalThis, "fetch", async (url) => ({ ok: true, arrayBuffer: async () => url }));
  assert.equal(pieceSource, null);
  assert.deepEqual(await readPiece("audio/7.flac", 240000, 240000), { bytes: "/data/audio/7.flac" });
  setPieceReader(async (...args) => ({ bytes: args.slice(0, 3), piece: {} }), 4);
  assert.equal(pieceSource.lanes, 4);
  assert.deepEqual((await readPiece("a", 1, 2)).bytes, ["a", 1, 2]);
});

// The desktop app's catalog has no channel masks: its pieces bring their own.
test("a 7.1.4 piece from the desktop app's data route arrives in the player as stereo", async (t) => {
  t.after(() => setPieceReader(null));
  // FL FR C LFE BL BR SL SR HFL HFR HBL HBR
  const samples = [8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384];
  const wav = cutWav(new Uint8Array(wavBytes(samples, 12)), 0, 1, 0x2d63f);
  t.mock.method(globalThis, "fetch", async () => ({
    ok: true,
    headers: new Headers({ "X-Audio-Piece": "0 1 1" }),
    arrayBuffer: async () => wav.buffer,
  }));
  setPieceReader(fetchPiece, 2);
  const store = new Recordings({ blank }),
    stream = store.stream("audio/9.wav", 48000);
  store.claim("me", [{ stream }]);
  await store.until(() => stream.covers());
  const piece = stream.pieces.get(0),
    h = Math.SQRT1_2,
    [fl, fr, c, , bl, br, sl, sr, hfl, hfr, hbl, hbr] = samples;
  assert.equal(piece.numberOfChannels, 2);
  assert.ok(Math.abs(piece.getChannelData(0)[0] - (fl + h * (c + sl + bl + hfl) + 0.5 * hbl) / 32768) < 1e-6);
  assert.ok(Math.abs(piece.getChannelData(1)[0] - (fr + h * (c + sr + br + hfr) + 0.5 * hbr) / 32768) < 1e-6);
});
