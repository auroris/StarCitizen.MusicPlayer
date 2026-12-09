// Stand-ins for decoded audio: an AudioBuffer's shape, and a source of pieces
// whose reads the test settles by hand.
import { PIECE, Recordings } from "../../src/audio/recordings.ts";

export class FakeBuffer {
  constructor(channels, frames, rate) {
    Object.assign(this, { numberOfChannels: channels, length: Math.max(1, frames), sampleRate: rate });
    this.duration = this.length / rate;
    this.data = Array.from({ length: channels }, () => new Float32Array(Math.min(this.length, 64)));
  }
  getChannelData(c) {
    return this.data[c];
  }
  copyToChannel(source, c, at) {
    (this.copies ??= []).push([c, at, source.length]);
  }
}
export const blank = (channels, frames, rate) => new FakeBuffer(channels, frames, rate);

// A 16-bit WAV of `samples` (interleaved).
export function wavBytes(samples, channels = 1, rate = 48000) {
  const bytes = new ArrayBuffer(44 + samples.length * 2),
    view = new DataView(bytes);
  const text = (at, s) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((v, i) => view.setInt16(44 + i * 2, v, true));
  return bytes;
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

// A store over recordings `total` frames long ({ path: frames } for others).
// Each read waits in `asked` as { path, index, signal }; answer(k) settles
// the k-th still waiting (the first by default) with its piece, fail(k, text)
// rejects it, whole(k) answers with the recording undivided.
export function pieceStore({ total = 3 * PIECE + 1000, totals = {}, lanes = 1 } = {}) {
  const asked = [],
    waiting = [];
  const lengthOf = (path) => totals[path] ?? total;
  const store = new Recordings({
    lanes: () => lanes,
    blank,
    decode: async ({ path }) => new FakeBuffer(2, lengthOf(path), 48000),
    read: (path, from, frames, signal) =>
      new Promise((resolve, reject) => {
        const ask = { path, index: from / PIECE, signal, resolve, reject };
        asked.push(ask);
        waiting.push(ask);
      }),
  });
  // Pieces are full length to the store, though their WAV holds two frames.
  const reply = (ask) => {
    const all = lengthOf(ask.path),
      start = ask.index * PIECE,
      frames = Math.max(0, Math.min(PIECE, all - start));
    return { bytes: wavBytes([1, 2, 3, 4], 2), piece: { start, frames, total: all } };
  };
  const take = (k) => waiting.splice(k, 1)[0];
  const original = store.make.bind(store);
  store.make = (pcm, ...rest) => {
    const buffer = original(pcm, ...rest);
    buffer.length = made.frames;
    return buffer;
  };
  const made = { frames: PIECE };
  async function answer(k = 0) {
    const ask = take(k),
      r = reply(ask);
    made.frames = r.piece.frames;
    ask.resolve(r);
    await settle();
  }
  return {
    store,
    asked,
    waiting,
    names: () => waiting.map((a) => a.path + "#" + a.index),
    answer,
    async whole(k = 0) {
      const ask = take(k);
      ask.resolve({ bytes: { path: ask.path } });
      await settle();
    },
    async fail(k = 0, text = "Missing audio") {
      take(k).reject(Error(text));
      await settle();
    },
    // Answers every read until none is waiting.
    async drain() {
      while (waiting.length) await answer();
    },
    settle,
  };
}
