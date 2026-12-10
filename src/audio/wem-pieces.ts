// Decoding part of a Wwise Vorbis recording without the rest of it. The
// recording's seek table says, every thousand frames or so, which packet
// starts which frame; a decoder started on such a packet gives exactly the
// audio from that frame on. So a stretch of frames needs only the head of
// the recording (format, seek table, codebooks) and the packets that cover
// it, wrapped up as a short recording of their own.
//
// A recording is read through `read(start, length)` → its bytes (a
// Uint8Array, or a promise of one: an archive on disk answers at once, a
// file on a web server after a range request). Shared by the desktop app's
// audio worker, the web player's archive worker and src/workers/wem-worker.ts.

export type ReadRange = (start: number, length: number) => Uint8Array | Promise<Uint8Array>;
export interface Recording { size: number; read: ReadRange }
type Layout = NonNullable<Awaited<ReturnType<typeof vorbisLayout>>>;

const HEAD = 64 * 1024; // read first; the rest of a long seek table follows
const tag = (bytes: Uint8Array, at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const ascii = (bytes: Uint8Array, at: number, text: string) => {
  for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i);
};
function join(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// Where a recording's frames are, or null when it cannot be cut (not Wwise
// Vorbis, or without a seek table): { channels, rate, frames, mask, fmt,
// setup, at, bytes, end }. Seek point k starts frame at[k] with the packet at
// byte bytes[k]; point 0 is the first packet. `end` is where the packets
// stop. `mask` is the speakers its channels are for (Wwise's channel mask), 0
// when its channels are not speakers (anonymous, ambisonic). `size` is the
// recording's length in bytes, when known.
export async function vorbisLayout(read: ReadRange, size = Infinity) {
  let head = await read(0, Math.min(size, HEAD));
  if (head.length < 12 || tag(head, 0) !== "RIFF" || tag(head, 8) !== "WAVE") return null;
  let data = view(head),
    fmt,
    body;
  for (let p = 12; p + 8 <= head.length && !body; ) {
    const length = data.getUint32(p + 4, true);
    if (tag(head, p) === "fmt ") fmt = { at: p + 8, length };
    if (tag(head, p) === "data") body = { at: p + 8, length };
    p += 8 + length + (length & 1);
  }
  if (!fmt || !body || fmt.length !== 66 || fmt.at + 66 > head.length || data.getUint16(fmt.at, true) !== 0xffff)
    return null;
  const channels = data.getUint16(fmt.at + 2, true),
    rate = data.getUint32(fmt.at + 4, true),
    frames = data.getUint32(fmt.at + 24, true),
    // AkChannelConfig: 8 bits of channel count, 4 of type (1: speakers), 20 of mask.
    config = data.getUint32(fmt.at + 20, true),
    seek = data.getUint32(fmt.at + 40, true),
    audio = data.getUint32(fmt.at + 44, true),
    end = Math.min(size, body.at + body.length);
  if (!channels || !rate || !frames || !seek || seek % 4 || audio <= seek || body.at + audio >= end) return null;
  if (head.length < body.at + audio) {
    head = join([head, await read(head.length, body.at + audio - head.length)]);
    if (head.length < body.at + audio) return null;
    data = view(head);
  }
  const count = seek / 4,
    at = new Uint32Array(count + 1),
    bytes = new Uint32Array(count + 1);
  bytes[0] = body.at + audio;
  // The table counts frames and bytes on from the entry before; bytes start
  // where the table ends.
  let points = 1,
    frame = 0,
    offset = body.at + seek;
  for (let k = 0; k < count; k++) {
    frame += data.getUint16(body.at + k * 4, true);
    offset += data.getUint16(body.at + k * 4 + 2, true);
    if (frame <= at[points - 1] || offset <= bytes[points - 1] || offset >= end) continue;
    at[points] = frame;
    bytes[points++] = offset;
  }
  return {
    channels,
    rate,
    frames,
    mask: ((config >>> 8) & 15) === 1 ? config >>> 12 : 0,
    fmt: head.slice(fmt.at, fmt.at + 66),
    setup: head.slice(body.at + seek, body.at + audio),
    at: at.subarray(0, points),
    bytes: bytes.subarray(0, points),
    end,
  };
}

// The first index in sorted `list` whose value is not below `value`.
function lowerBound(list: Uint32Array, value: number) {
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// What frames [from, from + count) of a recording take: the bytes [start,
// stop) to read, which decode from frame `first`, so the frames wanted are
// the `frames` after the first `skip` decoded. Both ends are kept inside the
// recording.
export function pieceSpan(layout: Layout, from: number, count: number) {
  from = Math.max(0, Math.min(layout.frames, from));
  const to = Math.max(from, Math.min(layout.frames, from + count)),
    a = Math.max(0, lowerBound(layout.at, from + 1) - 1),
    // The packet a seek point starts still belongs to the frames before it.
    b = lowerBound(layout.at, to) + 1;
  return {
    first: layout.at[a],
    skip: from - layout.at[a],
    frames: to - from,
    start: layout.bytes[a],
    stop: b < layout.bytes.length ? layout.bytes[b] : layout.end,
  };
}

// A recording of `frames` frames made of the packets in `body`.
export function pieceWem(layout: Layout, body: Uint8Array, frames: number) {
  const size = layout.fmt.length,
    head = new Uint8Array(28 + size),
    data = view(head);
  ascii(head, 0, "RIFF");
  data.setUint32(4, 20 + size + layout.setup.length + body.length, true);
  ascii(head, 8, "WAVEfmt ");
  data.setUint32(16, size, true);
  head.set(layout.fmt, 20);
  data.setUint32(20 + 24, frames, true);
  data.setUint32(20 + 40, 0, true); // no seek table: the codebooks come first
  data.setUint32(20 + 44, layout.setup.length, true);
  ascii(head, 20 + size, "data");
  data.setUint32(24 + size, layout.setup.length + body.length, true);
  return join([head, layout.setup, body]);
}

// KSDATAFORMAT_SUBTYPE_PCM, the sub-format of an extensible WAV of PCM.
const PCM_GUID = [1, 0, 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71];

// The frames [skip, skip + frames) of a PCM WAV, as a WAV of their own. With
// more than two channels and the speakers they are for (`mask`), the WAV says
// so (WAVE_FORMAT_EXTENSIBLE), as vgmstream's own WAV does not: the player
// folds such a piece to stereo by its speakers (src/audio/downmix.ts).
export function cutWav(wav: Uint8Array, skip: number, frames: number, mask = 0) {
  const data = view(wav);
  let fmt, body;
  for (let p = 12; p + 8 <= wav.length && !body; ) {
    const length = data.getUint32(p + 4, true);
    if (tag(wav, p) === "fmt ") fmt = p + 8;
    if (tag(wav, p) === "data") body = { at: p + 8, length: Math.min(length, wav.length - p - 8) };
    p += 8 + length + (length & 1);
  }
  if (!fmt || !body) throw Error("Decoded audio is not a WAV");
  const block = data.getUint16(fmt + 12, true);
  if (!block || body.length < (skip + frames) * block) throw Error("Decoded audio is incomplete");
  return pcmWav(data.getUint16(fmt + 2, true), data.getUint32(fmt + 4, true), mask,
    wav.subarray(body.at + skip * block, body.at + (skip + frames) * block));
}

function pcmWav(channels: number, rate: number, mask: number, samples: Uint8Array) {
  const size = mask && channels > 2 ? 40 : 16,
    at = 28 + size,
    out = new Uint8Array(at + samples.length),
    head = view(out);
  ascii(out, 0, "RIFF");
  head.setUint32(4, out.length - 8, true);
  ascii(out, 8, "WAVEfmt ");
  head.setUint32(16, size, true);
  head.setUint16(20, 1, true);
  head.setUint16(22, channels, true);
  head.setUint32(24, rate, true);
  head.setUint32(28, rate * channels * 2, true);
  head.setUint16(32, channels * 2, true);
  head.setUint16(34, 16, true);
  if (size === 40) {
    head.setUint16(20, 0xfffe, true);
    head.setUint16(36, 22, true);
    head.setUint16(38, 16, true);
    head.setUint32(40, mask, true);
    out.set(PCM_GUID, 44);
  }
  ascii(out, at - 8, "data");
  head.setUint32(at - 4, samples.length, true);
  out.set(samples, at);
  return out;
}

// Frames [from, from + count) of `recording` ({ size, read }) as a 16-bit
// WAV, with where they are: { wav, piece: { start, frames, total } }. Null
// when the recording cannot be cut; the caller then decodes all of it.
// `decode(wem)` gives a recording's WAV; `layout` may be passed when known.
export async function decodePiece(recording: Recording, from: number, count: number,
  decode: (wem: Uint8Array) => Uint8Array | Promise<Uint8Array>, layout?: Layout | null | Promise<Layout | null>) {
  layout = layout === undefined ? await vorbisLayout(recording.read, recording.size) : await layout;
  if (!layout) return null;
  const span = pieceSpan(layout, from, count);
  const piece = { start: span.first + span.skip, frames: span.frames, total: layout.frames };
  if (!span.frames) return { wav: pcmWav(layout.channels, layout.rate, layout.mask, new Uint8Array()), piece };
  const body = await recording.read(span.start, span.stop - span.start);
  const wav = await decode(pieceWem(layout, body, span.skip + span.frames));
  return {
    wav: cutWav(wav, span.skip, span.frames, layout.mask),
    piece,
  };
}

// Keeps the layouts of the `limit` recordings asked for last, so each piece
// after a recording's first costs one read: one in use is kept however many
// others came first (least recently used goes). `key` names the recording. A
// layout that could not be read is asked for again.
export function layoutMemo(limit = 64) {
  const known = new Map<string, Promise<Layout | null>>(); // in order of use, the last used last
  return (key: string, recording: Recording) => {
    let layout = known.get(key);
    known.delete(key);
    if (!layout) {
      layout = vorbisLayout(recording.read, recording.size);
      layout.catch(() => known.get(key) === layout && known.delete(key));
    }
    known.set(key, layout);
    if (known.size > limit) known.delete(known.keys().next().value!);
    return layout;
  };
}
