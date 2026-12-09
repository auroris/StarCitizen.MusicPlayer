interface Field { name: string; index: number; type: number; array: number }

// DataCore stores structure definitions, typed value pools, then instances.
export function musicRecords(b: Buffer) {
  if (b.length < 120) throw Error("Unsupported DataCore layout");
  const u16 = (p: number) => b.readUInt16LE(p),
    u32 = (p: number) => b.readUInt32LE(p),
    s32 = (p: number) => b.readInt32LE(p);
  const hex = (p: number, n: number) => b.toString("hex", p, p + n);
  function string(base: number, i: number) {
    // Strings must end inside their own pool: values ends where names starts.
    const limit = base === names ? names + h[29] : names,
      p = base + i,
      end = p < limit ? b.subarray(0, limit).indexOf(0, p) : -1;
    if (end < 0) throw Error("Invalid DataCore string");
    return b.toString("utf8", p, end);
  }
  const h = Array.from({ length: 30 }, (_, i) => u32(4 * i));
  const [ns, np, ne, nm, nr] = h.slice(4, 9);
  const types = [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 10, 13, 15, 272, 528, 784,
  ];
  const size = Object.fromEntries(
    types.map((t, i) => [
      t,
      [1, 1, 2, 4, 8, 1, 2, 4, 8, 4, 8, 16, 4, 4, 4, 8, 8, 20][i],
    ]),
  );
  const structBase = 120,
    propBase = structBase + 16 * ns,
    mapBase = propBase + 12 * np + 8 * ne,
    recordBase = mapBase + 8 * nm;
  const pool: Record<number, number> = {};
  let values = 0, names = 0, data = 0, recordSize = 0, matched = false;
  for (recordSize of [32, 36]) {
    let off = recordBase + recordSize * nr;
    for (const t of [...types.slice(1, 9), 1, ...types.slice(9)]) {
      pool[t] = off;
      off += h[9 + types.indexOf(t)] * size[t];
    }
    values = off + h[27] * 4;
    names = values + h[28];
    data = names + h[29];
    if (data <= b.length && names < b.length && structBase + 4 <= b.length) {
      try {
        if (/^[A-Za-z_]\w*$/.test(string(names, u32(structBase)))) {
          matched = true;
          break;
        }
      } catch {}
    }
  }
  if (!matched) throw Error("Unsupported DataCore layout");
  const records = new Map<string, { name: string; source: string; guidBytes: string }>(),
    refs = new Map<string, string>(),
    widths = new Map<number, number>(),
    fields = new Map<number, Field[]>(),
    starts = new Map<number, number>();
  for (let i = 0; i < nr; i++) {
    const p = recordBase + i * recordSize,
      q = p + recordSize - 24,
      t = u32(q),
      k = u16(q + 20);
    const record = {
      name: string(names, u32(p)),
      source: string(values, u32(p + 4)),
      guidBytes: hex(q + 4, 16),
    };
    records.set(t + "/" + k, record);
    refs.set(record.guidBytes, record.name);
    widths.set(t, u16(q + 22));
  }
  const ancestors = new Set(), inline = new Set(), counts = new Map();
  function props(t: number): Field[] {
    if (fields.has(t)) return fields.get(t)!;
    if (t >= ns || ancestors.has(t) || ancestors.size >= 128) throw Error("Invalid DataCore structure");
    ancestors.add(t);
    const p = structBase + t * 16,
      parent = s32(p + 4),
      a = parent < 0 ? [] : [...props(parent)];
    if (u16(p + 10) + u16(p + 8) > np) throw Error("Invalid DataCore property range");
    for (let i = 0; i < u16(p + 8); i++) {
      const q = propBase + 12 * (u16(p + 10) + i);
      const type = u16(q + 6);
      if (type !== 16 && !Object.hasOwn(size, type)) throw Error("Unknown DataCore property type");
      a.push({
        name: string(names, u32(q)),
        index: u16(q + 4),
        type,
        array: u16(q + 8),
      });
    }
    ancestors.delete(t);
    fields.set(t, a);
    return a;
  }
  function width(t: number): number {
    if (!widths.has(t)) {
      if (inline.has(t) || inline.size >= 128) throw Error("Invalid inline DataCore structure");
      inline.add(t);
      widths.set(
        t,
        props(t).reduce(
          (n, f) =>
            n + (f.array ? 8 : f.type === 16 ? width(f.index) : size[f.type]),
          0,
        ),
      );
      inline.delete(t);
    }
    return widths.get(t)!;
  }
  for (let i = 0; i < nm; i++) {
    const p = mapBase + i * 8,
      count = u32(p),
      t = u32(p + 4);
    counts.set(t, count);
    starts.set(t, data);
    if (count) data += width(t) * count;
  }
  if (data !== b.length) throw Error("Unsupported DataCore layout");
  function scalar(t: number, index: number, p: number, depth: number) {
    switch (t) {
      case 1:
      case 6:
        return b[p];
      case 2:
        return b.readInt8(p);
      case 3:
        return b.readInt16LE(p);
      case 4:
        return s32(p);
      case 5:
        return (JSON as JSON & { rawJSON(text: string): object }).rawJSON(String(b.readBigInt64LE(p)));
      case 7:
        return u16(p);
      case 8:
        return u32(p);
      case 9:
        return (JSON as JSON & { rawJSON(text: string): object }).rawJSON(String(b.readBigUInt64LE(p)));
      case 11:
        return b.readFloatLE(p);
      case 12:
        return b.readDoubleLE(p);
      case 10:
      case 13:
      case 15:
        return string(values, u32(p));
      case 14:
        return hex(p, 16);
      case 784: {
        const guid = hex(p + 4, 16);
        return refs.get(guid) ?? guid;
      }
      case 16:
        return object(index, p, depth + 1);
      case 272:
      case 528: {
        const k = u32(p),
          j = u32(p + 4);
        if (k >= ns || j === 0xffffffff) return null;
        if (j >= (counts.get(k) ?? 0)) throw Error("Invalid DataCore reference");
        return (
          records.get(k + "/" + j)?.name ??
          (depth > 7
            ? [k, j]
            : object(k, starts.get(k)! + j * width(k), depth + 1))
        );
      }
      default:
        throw Error("Unsupported DataCore value " + t);
    }
  }
  let remaining = 4000000;
  function object(t: number, p: number, depth: number) {
    if (t >= ns) throw Error("Invalid DataCore structure");
    if (depth > 128 || !Number.isSafeInteger(p) || p + width(t) > b.length || --remaining < 0)
      throw Error("Invalid DataCore object bounds");
    const o: Record<string, unknown> = Object.create(null),
      end = p + width(t);
    o.$type = string(names, u32(structBase + t * 16));
    for (const f of props(t)) {
      const stride = f.type === 16 ? width(f.index) : size[f.type];
      // Record headers supply widths; the fields must still fit inside one.
      if (p + (f.array ? 8 : stride) > end) throw Error("Invalid DataCore structure width");
      if (f.array) {
        const count = u32(p),
          start = u32(p + 4),
          base = f.type === 16 ? starts.get(f.index)! : pool[f.type];
        const available = f.type === 16 ? counts.get(f.index) : h[9 + types.indexOf(f.type)];
        if (count && (start + count > (available ?? 0) || (remaining -= count) < 0))
          throw Error("Invalid DataCore array bounds");
        o[f.name] = Array.from({ length: count }, (_, i) =>
          scalar(f.type, f.index, base + (start + i) * stride, depth),
        );
        p += 8;
      } else {
        o[f.name] = scalar(f.type, f.index, p, depth);
        p += stride;
      }
    }
    return o;
  }
  const result = [];
  for (const [key, r] of records)
    if (/musiclogic/i.test(r.name + r.source) || /\/music\//i.test(r.source)) {
      const [t, i] = key.split("/").map(Number);
      if (!(i < (counts.get(t) ?? 0))) throw Error("Invalid DataCore record");
      result.push({ ...r, fields: object(t, starts.get(t)! + i * width(t), 0) });
    }
  return result;
}
