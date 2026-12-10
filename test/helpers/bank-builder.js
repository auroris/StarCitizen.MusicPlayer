// Writes Wwise v154 bank bytes in the order extractor/bank-*.js reads them,
// so a test can describe one HIRC object without offset arithmetic. Block
// helpers return Buffers; BankWriter chains primitives and raw blocks. What
// the parsers step over is written as zeros of the sizes they skip
// (extractor/bank-layout.js).
import { BANK_VERSION, BASE, FX_SLOT, HAS_AUX, SOURCE_TAIL } from "../../extractor/bank-layout.ts";

export class BankWriter {
  constructor() {
    this.parts = [];
  }
  put(size, write) {
    const b = Buffer.alloc(size);
    write(b);
    this.parts.push(b);
    return this;
  }
  u8(v) {
    return this.put(1, (b) => b.writeUInt8(v));
  }
  u16(v) {
    return this.put(2, (b) => b.writeUInt16LE(v));
  }
  s16(v) {
    return this.put(2, (b) => b.writeInt16LE(v));
  }
  u32(v) {
    return this.put(4, (b) => b.writeUInt32LE(v >>> 0));
  }
  s32(v) {
    return this.put(4, (b) => b.writeInt32LE(v));
  }
  f32(v) {
    return this.put(4, (b) => b.writeFloatLE(v));
  }
  d64(v) {
    return this.put(8, (b) => b.writeDoubleLE(v));
  }
  // Big-endian 7-bit groups, high bit set on every byte but the last.
  vari(v) {
    const out = [v % 128];
    for (v = Math.floor(v / 128); v > 0; v = Math.floor(v / 128))
      out.unshift((v % 128) | 128);
    this.parts.push(Buffer.from(out));
    return this;
  }
  // -1 is written as 0xffffffff, which Reader.id() reads back as "-1".
  id(v) {
    return this.u32(+v === -1 ? 0xffffffff : +v);
  }
  str(v) {
    this.parts.push(Buffer.from(v + "\0", "utf8"));
    return this;
  }
  zeros(n) {
    this.parts.push(Buffer.alloc(n));
    return this;
  }
  raw(...bufs) {
    this.parts.push(...bufs);
    return this;
  }
  // A typed value: a number is f32, [kind, v] picks the writer.
  value(v) {
    return Array.isArray(v) ? this[v[0]](v[1]) : this.f32(v);
  }
  build() {
    return Buffer.concat(this.parts);
  }
}
export const w = () => new BankWriter();

// Property bundle: [[propId, value]], value as for BankWriter.value.
export function props(entries = []) {
  const out = w().u8(entries.length);
  for (const [id] of entries) out.u8(id);
  for (const [, v] of entries) out.value(v);
  return out.build();
}
// Ranged property bundle: [[propId, min, max]].
export function rangeProps(entries = []) {
  const out = w().u8(entries.length);
  for (const [id] of entries) out.u8(id);
  for (const [, min, max] of entries) out.value(min).value(max);
  return out.build();
}
// State property bundle: u16 count and ids, f32 values.
export function stateProps(entries = []) {
  const out = w().u16(entries.length);
  for (const [id] of entries) out.u16(id);
  for (const [, v] of entries) out.f32(v);
  return out.build();
}
// Graph points: [[from, to, interp]].
export function graph(points = []) {
  const out = w();
  for (const [from, to, interp = 4] of points) out.f32(from).f32(to).u32(interp);
  return out.build();
}
export function rtpcCurve({
  rtpcId = 0, type = 0, accum = 0, param = 0, curveId = 0, scaling = 0, points = [],
} = {}) {
  return w().id(rtpcId).u8(type).u8(accum).vari(param).id(curveId).u8(scaling)
    .u16(points.length).raw(graph(points)).build();
}
export function rtpc(curves = []) {
  return w().u16(curves.length).raw(...curves.map(rtpcCurve)).build();
}
// State chunks: props are [[vari propId, u8 accumType, u8 inDb]] (or legacy
// [[vari propId, u16 extra]]); groups are [{ id, sync, states: [{ id, props:
// [[paramId, f32]] }] }].
export function states({ props: ids = [], groups = [] } = {}) {
  const out = w().vari(ids.length);
  for (const entry of ids) {
    if (entry.length >= 3) out.vari(entry[0]).u8(entry[1]).u8(entry[2]);
    else out.vari(entry[0]).u16(entry[1] ?? 0);
  }
  out.vari(groups.length);
  for (const g of groups) {
    out.id(g.id).u8(g.sync ?? 0).vari(g.states.length);
    for (const s of g.states) out.id(s.id).raw(stateProps(s.props));
  }
  return out.build();
}
// The effect list NodeBaseParams opens with: { override, bypassAll, slots:
// [{ index, id, bypass, shareSet, rendered }] } (FX_SLOT bits; a slot's
// index defaults to its place).
export function fxList({ override = 0, bypassAll = 0, slots = [] } = {}) {
  const out = w().u8(override).u8(slots.length);
  if (slots.length) out.u8(bypassAll);
  slots.forEach(({ index, id = 0, bypass, shareSet, rendered }, i) =>
    out.u8(index ?? i).id(id).u8((bypass ? FX_SLOT.bypass : 0) | (shareSet ? FX_SLOT.shareSet : 0) | (rendered ? FX_SLOT.rendered : 0)));
  return out.build();
}
// NodeBaseParams. With no options it is the 31-byte empty block.
export function base({
  fx, parent = 0, props: p = [], ranges = [], positioning, aux,
  virtualQueue = 0, states: s, rtpc: curves = [],
} = {}) {
  // No metadata slots.
  const out = w().raw(fxList(fx)).zeros(BASE.metadataOverride).u8(0).zeros(BASE.overrideBus).id(parent)
    .zeros(BASE.priorityBits).raw(props(p), rangeProps(ranges));
  // positioning: { bits, paths: [vertices, items] } writes the 3D path block.
  const bits = positioning?.bits ?? 0;
  out.u8(bits);
  if ((bits & 3) === 3) {
    out.zeros(BASE.bits3d);
    if ((bits >> 5) & 3) {
      const [a = 0, b = 0] = positioning.paths ?? [];
      out.zeros(BASE.pathMode).u32(a).zeros(BASE.pathVertex * a).u32(b).zeros(BASE.pathItem * b);
    }
  }
  out.u8(aux ? HAS_AUX : 0);
  if (aux) out.zeros(BASE.auxBuses);
  out.zeros(BASE.beforeVirtualQueue).u8(virtualQueue).zeros(BASE.afterVirtualQueue)
    .raw(states(s), rtpc(curves));
  return out.build();
}
export const emptyBase = base;
export function children(ids = []) {
  const out = w().u32(ids.length);
  for (const id of ids) out.id(id);
  return out.build();
}
// Media source; plugin types with low nibble 2 carry a sized parameter blob.
// `stream` is its StreamType: 0 in a bank, 1 prefetch, 2 streamed (STREAMED).
export function source({ plugin = 0x00040001, media = 0, blob, stream = 0 } = {}) {
  const out = w().u32(plugin).u8(stream).id(media).zeros(SOURCE_TAIL);
  if ((plugin & 15) === 2) out.u32(blob?.length ?? 0).raw(blob ?? Buffer.alloc(0));
  return out.build();
}
// A CAkFxBase body (types 16 and 17): the plug-in id, its parameter block,
// media (index u8, source id u32), RTPC curves, state chunks and plug-in
// property values [[propertyId, accum, value]].
export function fxObject({ plugin = 0, params = Buffer.alloc(0), media = [], rtpc: curves = [], states: s, values = [] } = {}) {
  const out = w().u32(plugin).u32(params.length).raw(params).u8(media.length);
  for (const [index, id] of media) out.u8(index).id(id);
  out.raw(rtpc(curves), states(s)).u16(values.length);
  for (const [id, accum = 0, v = 0] of values) out.vari(id).u8(accum).f32(v);
  return out.build();
}
// Parametric EQ parameters: bands [{ type, gain, freq, q, on }] (three are
// written, missing ones off), then the output level and process-LFE flag.
export function eqParams({ bands = [], output = 0, lfe = 0 } = {}) {
  const out = w();
  for (let i = 0; i < 3; i++) {
    const { type = 6, gain = 0, freq = 1000, q = 1, on = 0 } = bands[i] ?? {};
    out.u32(type).f32(gain).f32(freq).f32(q).u8(on);
  }
  return out.f32(output).u8(lfe).build();
}
export const gainParams = ({ gain = 0, lfe = 0 } = {}) => w().f32(gain).f32(lfe).build();
// Flanger parameters in their block's order.
export function flangerParams({
  delay = 1, dry = 1, ffwd = 1, fback = 0, depth = 0, frequency = 1, waveform = 0,
  smooth = 0, pwm = 50, phase = 0, phaseMode = 0, spread = 0, output = 0, mix = 50,
  lfo = 1, center = 0, lfe = 0,
} = {}) {
  return w().f32(delay).f32(dry).f32(ffwd).f32(fback).f32(depth).f32(frequency).u32(waveform)
    .f32(smooth).f32(pwm).f32(phase).u32(phaseMode).f32(spread).f32(output).f32(mix)
    .u8(lfo).u8(center).u8(lfe).build();
}
export function fade({ time = 0, curve = 4, offset = 0 } = {}) {
  return w().s32(time).u32(curve).s32(offset).build();
}
export function rule({
  src = [], dst = [], srcFade, sync = 0, srcCue = 0, postExit = 0,
  dstFade, dstCue = 0, jumpTo = 0, jumpType = 0, entry = 0, preEntry = 0,
  matchCue = 0, object,
} = {}) {
  const out = w().u32(src.length);
  for (const id of src) out.id(id);
  out.u32(dst.length);
  for (const id of dst) out.id(id);
  out.raw(fade(srcFade)).u32(sync).u32(srcCue).u8(postExit);
  out.raw(fade(dstFade)).u32(dstCue).id(jumpTo).u16(jumpType).u16(entry)
    .u8(preEntry).u8(matchCue);
  out.u8(object ? 1 : 0);
  if (object)
    out.id(object.segment ?? 0).raw(fade(object.fadeIn), fade(object.fadeOut))
      .u8(object.preEntry ?? 0).u8(object.postExit ?? 0);
  return out.build();
}
export function rules(list = []) {
  return w().u32(list.length).raw(...list.map(rule)).build();
}
export function meter({
  gridPeriod = 1000, gridOffset = 0, tempo = 120, beats = 4, beatValue = 4, flag = 0,
} = {}) {
  return w().d64(gridPeriod).d64(gridOffset).f32(tempo).u8(beats).u8(beatValue)
    .u8(flag).build();
}
export function stinger({
  trigger = 0, segment = 0, sync = 0, cue = 0, dontRepeat = 0, lookAhead = 0,
} = {}) {
  return w().id(trigger).id(segment).u32(sync).u32(cue).s32(dontRepeat)
    .u32(lookAhead).build();
}
// The prefix every music node shares: flags, base, children, meter, stingers.
export function musicNode({ base: b, children: c = [], meter: m, stingers = [] } = {}) {
  return w().u8(0).raw(base(b), children(c), meter(m)).u32(stingers.length)
    .raw(...stingers.map(stinger)).build();
}
// A playlist item and its children (option objects), depth first.
export function playlistItem({
  segment = 0, id = 0, rsType = 0, loop = 1, loopMin = 0, loopMax = 0,
  weight = 50000, avoidRepeat = 0, useWeight = 0, shuffle = 0, children: kids = [],
} = {}) {
  return w().id(segment).id(id).u32(kids.length).id(rsType).s16(loop)
    .s16(loopMin).s16(loopMax).u32(weight).u16(avoidRepeat).u8(useWeight)
    .u8(shuffle).raw(...kids.map((kid) => playlistItem(kid))).build();
}
// What parseObject receives: the object id, then the body.
export function payload(id, ...body) {
  return w().id(id).raw(...body).build();
}
// A HIRC entry as stored in the chunk: type, size, id, body.
export function hircObject(type, id, ...body) {
  const p = payload(id, ...body);
  return w().u8(type).u32(p.length).raw(p).build();
}
export function chunk(tag, data) {
  const header = Buffer.alloc(8);
  header.write(tag, "ascii");
  header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, data]);
}
// A soundbank: BKHD, optional STMG, DIDX/DATA for embedded media
// ([[id, Buffer]]), then HIRC when objects (hircObject buffers) are given.
export function bank({ version = BANK_VERSION, bankId = 0, settings, media = [], objects } = {}) {
  const out = [chunk("BKHD", w().u32(version).u32(bankId).build())];
  if (settings) out.push(chunk("STMG", settings));
  if (media.length) {
    const index = w(), data = [];
    let offset = 0;
    for (const [id, bytes] of media) {
      index.u32(id).u32(offset).u32(bytes.length);
      data.push(bytes);
      offset += bytes.length;
    }
    out.push(chunk("DIDX", index.build()), chunk("DATA", Buffer.concat(data)));
  }
  if (objects)
    out.push(chunk("HIRC", w().u32(objects.length).raw(...objects).build()));
  return Buffer.concat(out);
}
