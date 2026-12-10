// Decoded audio for what is wanted now, and nothing else. Recordings are
// decoded in pieces of five seconds, each on its own, so what is heard first
// is decoded first and the rest follows while it plays.
//
// Whoever needs audio claims it under a name: claim(owner, wants, rank).
// A claim replaces that owner's last one. Pieces no claim covers are thrown
// away at once and their decoding is called off; the pieces claimed are
// decoded in order of rank, then the order the claim lists them. There is no
// other limit and no other cache: what is kept is what the claims say.
//
//   stream(path, rate, mask)   the recording's Stream (decodes nothing by
//                          itself); `mask` the speakers of its channels
//
// What is decoded is stereo or mono: a recording of more channels is folded
// to stereo as it is decoded, as Wwise folds it (src/audio/downmix.ts), by the
// mask the catalog gives or, failing that, the one in the piece's own WAV.
// Without a mask that fits, it is kept as it is and the Web Audio graph folds
// it at the output (src/audio/engine.ts): quad and 5.1 by Web Audio's rules
// (5.1 as Wwise does, quad not), any other count by keeping its first two
// channels.
//   claim(owner, wants, rank)   wants: [{ stream, from, to, first }] in
//                          seconds of the recording; `first` is decoded
//                          first, then on to `to`, then `from` up to it
//   release(owner)         drops the owner's claim
//   listen(fn)             fn() whenever a piece arrives or anything changes
//   until<T>(test: () => T | false | null | undefined)            resolves with test()'s first result that is not
//                          null, undefined or false; rejects when it throws
import { pieceSource, readPiece } from "./recording-source.ts";
import { foldInterleaved, foldPlanes, stereoGains } from "./downmix.ts";

export const PIECE = 240000; // frames in a piece: five seconds at 48 kHz

export class Stream {
  path: string;
  rate: number;
  mask?: number;
  total: number | null;
  whole: boolean;
  pieces: Map<number, AudioBuffer>;
  failed: unknown;

  constructor(path: string, rate = 48000, mask?: number) {
    this.path = path;
    this.rate = rate > 0 ? rate : 48000; // a guess until the first piece says
    this.mask = mask; // Wwise's channel mask, when the catalog says
    this.total = null; // frames, once the first piece is in
    this.whole = false; // from a source that cannot cut: one piece, all of it
    this.pieces = new Map(); // index → AudioBuffer
    this.failed = null;
  }
  // Seconds long, or null while that is unknown.
  get seconds() {
    return this.total == null ? null : this.total / this.rate;
  }
  index(frame: number) {
    return this.whole ? 0 : Math.max(0, Math.floor(frame / PIECE));
  }
  // The decoded piece holding `frame`: { buffer, start, frames }, else null.
  find(frame: number) {
    const index = this.index(frame),
      buffer = this.pieces.get(index);
    return buffer ? { buffer, start: this.whole ? 0 : index * PIECE, frames: buffer.length } : null;
  }
  // The pieces holding seconds [from, to), from the one holding `first` on
  // and then round to those before it. Until the length is known, only the
  // first: its answer says how many there are.
  indexes(from = 0, to = Infinity, first = from) {
    const start = this.index(Math.round(first * this.rate));
    if (this.whole) return [0];
    if (this.total == null) return [start];
    const end = Math.min(this.total, Math.ceil(to * this.rate)),
      lo = this.index(Math.round(from * this.rate)),
      hi = this.index(end - 1);
    if (!(end > 0) || lo > hi) return [];
    const list = [],
      begin = Math.min(hi, Math.max(lo, start));
    for (let i = begin; i <= hi; i++) list.push(i);
    for (let i = lo; i < begin; i++) list.push(i);
    return list;
  }
  // True when all of seconds [from, to) is decoded.
  covers(from = 0, to = Infinity) {
    return this.total != null && this.indexes(from, to).every((i) => this.pieces.has(i));
  }
}

// A 16-bit PCM WAV's channels, rate and interleaved samples, and its channel
// mask when it has one (WAVE_FORMAT_EXTENSIBLE; see cutWav in wem-pieces.ts).
export function readWav(bytes: ArrayBuffer) {
  const view = new DataView(bytes);
  let fmt, fmtSize, at, length;
  for (let p = 12; p + 8 <= view.byteLength && at == null; ) {
    const tag = String.fromCharCode(view.getUint8(p), view.getUint8(p + 1), view.getUint8(p + 2), view.getUint8(p + 3)),
      size = view.getUint32(p + 4, true);
    if (tag === "fmt ") [fmt, fmtSize] = [p + 8, size];
    if (tag === "data") [at, length] = [p + 8, Math.min(size, view.byteLength - p - 8)];
    p += 8 + size + (size & 1);
  }
  if (fmt == null || at == null || view.getUint16(fmt + 14, true) !== 16) throw Error("Unreadable audio piece");
  const channels = view.getUint16(fmt + 2, true),
    count = Math.floor(length! / 2);
  const extensible = (fmtSize ?? 0) >= 40 && fmt + 24 <= view.byteLength && view.getUint16(fmt, true) === 0xfffe;
  return {
    channels,
    rate: view.getUint32(fmt + 4, true),
    frames: Math.floor(count / channels),
    samples: at % 2 ? new Int16Array(bytes.slice(at, at + count * 2)) : new Int16Array(bytes, at, count),
    ...(extensible && { mask: view.getUint32(fmt + 20, true) }),
  };
}

const blankBuffer = (channels: number, frames: number, rate: number) =>
  new AudioBuffer({ length: Math.max(1, frames), numberOfChannels: channels, sampleRate: rate });

// A whole encoded recording. Needs no listener's gesture, unlike a context
// that plays.
function decodeWhole(bytes: ArrayBuffer) {
  return new OfflineAudioContext(2, 1, 48000).decodeAudioData(bytes);
}

type Want = { stream: Stream; from?: number; to?: number; first?: number };

export class Recordings {
  read: typeof readPiece;
  lanes: () => number;
  blank: typeof blankBuffer;
  decode: typeof decodeWhole;
  streams = new Map<string, Stream>();
  claims = new Map<string, { rank: number; wants: Want[] }>();
  pending = new Map<string, { stream: Stream; abort: AbortController }>();
  listeners = new Set<() => void>();
  held = new Set<Stream>();
  plan: [Stream, number][] = [];

  // read(path, from, frames, signal) as readPiece; lanes() how many reads run
  // at once; blank(channels, frames, rate) a silent AudioBuffer; decode(bytes)
  // an AudioBuffer from a whole encoded recording.
  constructor({ read = readPiece, lanes = () => pieceSource?.lanes ?? 2, blank = blankBuffer, decode = decodeWhole } = {}) {
    this.read = read;
    this.lanes = lanes;
    this.blank = blank;
    this.decode = decode;
  }
  // A path is one recording: its rate and mask are those it was first asked
  // for with.
  stream(path: string, rate?: number, mask?: number) {
    if (!this.streams.has(path)) this.streams.set(path, new Stream(path, rate, mask));
    return this.streams.get(path)!;
  }
  claim(owner: string, wants: Want[] = [], rank = 0) {
    wants = wants.map((w) => ({ stream: w.stream, from: w.from ?? 0, to: w.to ?? Infinity, first: w.first ?? w.from ?? 0 }));
    if (!wants.length) return this.release(owner);
    this.claims.delete(owner);
    this.claims.set(owner, { rank, wants });
    this.revise();
  }
  release(owner: string) {
    if (this.claims.delete(owner)) this.revise();
  }
  listen(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  // Runs the tests waiting in until() again.
  poke() {
    for (const fn of [...this.listeners]) fn();
  }
  until<T>(test: () => T | false | null | undefined) {
    return new Promise<T>((resolve, reject) => {
      let off: (() => void) | null = null,
        settled = false;
      const check = () => {
        if (settled) return;
        let result;
        try {
          result = test();
        } catch (error) {
          settled = true;
          off?.();
          return reject(error);
        }
        if (result == null || result === false) return;
        settled = true;
        off?.();
        resolve(result);
      };
      check();
      if (!settled) off = this.listen(check);
    });
  }
  // Decoded audio held, in bytes.
  get bytes() {
    let bytes = 0;
    for (const stream of this.held)
      for (const b of stream.pieces.values()) bytes += b.length * b.numberOfChannels * 4;
    return bytes;
  }
  // One buffer of a whole, fully decoded recording.
  join(stream: Stream) {
    if (stream.whole) return stream.pieces.get(0);
    if (!stream.pieces.has(0)) throw Error("The recording has no decoded audio.");
    const channels = stream.pieces.get(0)!.numberOfChannels,
      all = this.blank(channels, stream.total!, stream.rate);
    for (const [index, piece] of stream.pieces)
      for (let c = 0; c < channels; c++) all.copyToChannel(piece.getChannelData(c), c, index * PIECE);
    return all;
  }
  // A piece's AudioBuffer from readWav()'s result: stereo when `mask` (else
  // the WAV's own) says how to fold its channels; see the top of this file.
  make({ channels, rate, frames, samples, mask: own }: ReturnType<typeof readWav>, mask?: number) {
    const gains = stereoGains(mask, channels) ?? stereoGains(own, channels);
    const buffer = this.blank(gains ? 2 : channels, frames, rate);
    if (gains) {
      foldInterleaved(samples, gains, frames, 1 / 32768, [buffer.getChannelData(0), buffer.getChannelData(1)]);
      return buffer;
    }
    for (let c = 0; c < channels; c++) {
      const out = buffer.getChannelData(c);
      for (let i = 0, k = c; i < frames; i++, k += channels) out[i] = samples[k] / 32768;
    }
    return buffer;
  }
  // A whole decoded recording folded the same way, or as it is.
  fold(buffer: AudioBuffer, mask?: number) {
    const channels = buffer.numberOfChannels,
      gains = stereoGains(mask, channels);
    if (!gains) return buffer;
    const stereo = this.blank(2, buffer.length, buffer.sampleRate),
      planes = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
    foldPlanes(planes, gains, [stereo.getChannelData(0), stereo.getChannelData(1)]);
    return stereo;
  }

  // ── What to decode, what to drop ───────────────────────────────────────
  // The claims changed, or a recording's length became known: work out the
  // order again, drop what no claim covers, and get on with the rest.
  revise() {
    const keep = new Set(),
      claimed = new Set();
    this.plan = [];
    const ranked = [...this.claims.values()].sort((a, b) => a.rank - b.rank);
    for (const { wants } of ranked) {
      // The layers of a piece go forward together: every want's first piece,
      // then every want's second.
      const lists = wants.map((w) => w.stream.indexes(w.from, w.to, w.first));
      for (const w of wants) claimed.add(w.stream);
      for (let round = 0, more = true; more; round++) {
        more = false;
        for (let k = 0; k < wants.length; k++) {
          if (round >= lists[k].length) continue;
          more = true;
          const key = wants[k].stream.path + "#" + lists[k][round];
          if (keep.has(key)) continue;
          keep.add(key);
          this.plan.push([wants[k].stream, lists[k][round]]);
        }
      }
    }
    for (const stream of this.held) {
      for (const index of stream.pieces.keys()) if (!keep.has(stream.path + "#" + index)) stream.pieces.delete(index);
      // A recording nobody wants any more may be tried again later.
      if (!claimed.has(stream)) stream.failed = null;
      if (!stream.pieces.size && !stream.failed) this.held.delete(stream);
    }
    for (const [key, { abort }] of this.pending)
      if (!keep.has(key)) {
        this.pending.delete(key);
        abort.abort();
      }
    this.pump();
    this.poke();
  }
  pump() {
    const lanes = Math.max(1, this.lanes());
    for (const [stream, index] of this.plan) {
      if (this.pending.size >= lanes) return;
      const key = stream.path + "#" + index;
      if (stream.failed || stream.pieces.has(index) || this.pending.has(key)) continue;
      // A recording's first answer says how long it is and whether it comes
      // in pieces at all; nothing else of it is asked for until then.
      if (stream.total == null && [...this.pending.values()].some((p) => p.stream === stream)) continue;
      this.load(stream, index, key);
    }
  }
  async load(stream: Stream, index: number, key: string) {
    const abort = new AbortController(),
      mine = { stream, abort };
    this.pending.set(key, mine);
    let learned = false;
    try {
      const { bytes, piece } = await this.read(stream.path, index * PIECE, PIECE, abort.signal);
      if (abort.signal.aborted) return;
      if (piece) {
        const pcm = readWav(bytes);
        learned = stream.total !== piece.total || stream.rate !== pcm.rate;
        stream.rate = pcm.rate;
        stream.total = piece.total;
        if (piece.frames > 0) stream.pieces.set(index, this.make(pcm, stream.mask));
      } else {
        // A whole recording comes as the browser decodes it, with no mask of
        // its own: only the catalog's can fold it.
        const buffer = this.fold(await this.decode(bytes), stream.mask);
        if (abort.signal.aborted) return;
        stream.whole = learned = true;
        stream.rate = buffer.sampleRate;
        stream.total = buffer.length;
        stream.pieces = new Map([[0, buffer]]);
      }
      this.held.add(stream);
    } catch (error) {
      if (abort.signal.aborted) return;
      stream.failed = error;
      this.held.add(stream);
    } finally {
      if (this.pending.get(key) === mine) this.pending.delete(key);
      if (!abort.signal.aborted) {
        if (learned) this.revise();
        else {
          this.pump();
          this.poke();
        }
      }
    }
  }
}
