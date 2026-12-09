// Little-endian cursor over one HIRC object and the catalog output helpers.
import enums from "./bank-enums.json" with { type: "json" };
import type { Decimal, Enum, Id } from "../types/catalog.d.ts";

/** An object a parser is still filling in, under wwiser's field names: its
 * finished shape is in types/catalog.d.ts. */
export type Built = Record<string, any>;
/** Wwise's names for enum values, by enum and value (bank-enums.json). */
export const labels: Record<string, Record<string, string>> = enums;

export const singleton = <T>(xs: T[]): T | T[] => (xs.length === 1 ? xs[0] : xs);
export function append(obj: Built, key: string, value: unknown) {
  if (!(key in obj)) obj[key] = value;
  else obj[key] = ([] as unknown[]).concat(obj[key], value);
}
export class Reader {
  readonly bytes: Buffer;
  pos = 0;
  onSource?: (id: Id, banked: boolean) => void;

  constructor(bytes: Buffer) {
    this.bytes = bytes;
  }
  skip(n: number) {
    this.pos += n;
    if (this.pos > this.bytes.length) throw Error("Truncated HIRC object");
  }
  u8() {
    return this.bytes.readUInt8(this.pos++);
  }
  u16() {
    const v = this.bytes.readUInt16LE(this.pos);
    this.pos += 2;
    return v;
  }
  u32() {
    const v = this.bytes.readUInt32LE(this.pos);
    this.pos += 4;
    return v;
  }
  f32(): Decimal {
    const v = this.bytes.readFloatLE(this.pos);
    this.pos += 4;
    return v;
  }
  d64(): Decimal {
    const v = this.bytes.readDoubleLE(this.pos);
    this.pos += 8;
    return v;
  }
  vari() {
    let count = 0, v = 0,
      b;
    do {
      b = this.u8();
      v = v * 128 + (b & 127);
      if (++count > 5 || v > 0xffffffff) throw Error("Invalid variable-length bank integer");
    } while (b & 128);
    return v;
  }
  id(): Id {
    const n = this.u32();
    return n === 0xffffffff ? -1 : n;
  }
  str() {
    const end = this.bytes.indexOf(0, this.pos);
    if (end < 0) throw Error("Unterminated bank string");
    const v = this.bytes.toString("utf8", this.pos, end);
    this.pos = end + 1;
    return v;
  }
  list<T>(count: number, fn: (index: number) => T): T[] {
    if (count > this.bytes.length - this.pos)
      throw Error("Invalid bank list length " + count);
    return Array.from({ length: count }, (_, i) => fn(i));
  }
  // Layout tokens are field:type:optionalEnum. Only str fields contain text.
  fields(spec: string): Built {
    const out: Record<string, Decimal | string | Enum> = {};
    for (const token of spec.split(" ")) {
      const [key, type = "u32", fmt] = token.split(":");
      if (type === "str") {
        out[key] = this.str();
        continue;
      }
      const v =
        type === "s32"
          ? this.u32() | 0
          : type === "s16"
            ? (this.u16() << 16) >> 16
            : this[type as "u8" | "u16" | "u32" | "f32" | "d64" | "vari" | "id"]();
      out[key] = fmt
        ? { value: v, label: labels[fmt][v] ?? "?" }
        : v;
    }
    return out;
  }
}
/** Adds `{ [name]: items }` under `key`, a list of one as the item alone. */
export function group(out: Built, key: string, name: string, items: unknown[]) {
  if (items.length) append(out, key, { [name]: singleton(items) });
}
