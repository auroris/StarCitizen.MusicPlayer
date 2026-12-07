import test from "node:test";
import assert from "node:assert/strict";
import { fetchPiece, pieceSource, readPiece, setPieceReader } from "../public/recording-source.js";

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
