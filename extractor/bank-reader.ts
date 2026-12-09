// @ts-check
// Little-endian cursor over one HIRC object and the catalog output helpers.
import enums from "./bank-enums.json" with { type: "json" };
/** @import { Decimal, Enum, Id } from "../types/catalog.js" */

/** An object a parser is still filling in, under wwiser's field names: its
 * finished shape is in types/catalog.d.ts. @typedef {Record<string, any>} Built */
/** Wwise's names for enum values, by enum and value (bank-enums.json).
 * @type {Record<string, Record<string, string>>} */
export const labels = enums;

/** @template T @param {T[]} xs @returns {T | T[]} */
export const singleton = (xs) => (xs.length === 1 ? xs[0] : xs);
/** @param {Built} obj @param {string} key @param {unknown} value */
export function append(obj, key, value) {
  if (!(key in obj)) obj[key] = value;
  else obj[key] = /** @type {unknown[]} */ ([]).concat(obj[key], value);
}
/** wwiser's text for a float: "1.0", "-0.0", "1e-05".
 * @param {number} value @returns {Decimal} */
export function floating(value) {
  if (Object.is(value, -0)) return "-0.0";
  if (Number.isInteger(value) && Math.abs(value) < 1e16) return value + ".0";
  if (value && Math.abs(value) < 1e-4)
    return value.toExponential().replace(/e([+-])(\d)$/, "e$10$2");
  return String(value);
}
export class Reader {
  /** @param {Buffer} bytes */
  constructor(bytes) {
    this.bytes = bytes;
    this.pos = 0;
    /** Set by whoever wants to hear of the object's sources (bank-blocks.js).
     * @type {((id: Id, banked: boolean) => void) | undefined} */
    this.onSource = undefined;
  }
  /** @param {number} n */
  skip(n) {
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
  /** @returns {Decimal} */
  f32() {
    const v = this.bytes.readFloatLE(this.pos);
    this.pos += 4;
    return floating(v);
  }
  /** @returns {Decimal} */
  d64() {
    const v = this.bytes.readDoubleLE(this.pos);
    this.pos += 8;
    return floating(v);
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
  /** @returns {Id} */
  id() {
    const n = this.u32();
    return String(n === 0xffffffff ? -1 : n);
  }
  str() {
    const end = this.bytes.indexOf(0, this.pos);
    if (end < 0) throw Error("Unterminated bank string");
    const v = this.bytes.toString("utf8", this.pos, end);
    this.pos = end + 1;
    return v;
  }
  /** @template T @param {number} count @param {(index: number) => T} fn @returns {T[]} */
  list(count, fn) {
    if (count > this.bytes.length - this.pos)
      throw Error("Invalid bank list length " + count);
    return Array.from({ length: count }, (_, i) => fn(i));
  }
  // Layout tokens are field:type:optionalEnum. Catalog fields retain their
  // decimal text and optional Wwise labels for existing player sessions.
  /** @param {string} spec @returns {Record<string, any>} */
  fields(spec) {
    /** @type {Record<string, Decimal | Enum>} */
    const out = {};
    for (const token of spec.split(" ")) {
      const [key, type = "u32", fmt] = token.split(":");
      const v =
        type === "s32"
          ? this.u32() | 0
          : type === "s16"
            ? (this.u16() << 16) >> 16
            : this[/** @type {"u8" | "u16" | "u32" | "f32" | "d64" | "vari" | "id" | "str"} */ (type)]();
      out[key] = fmt
        ? { value: String(v), label: labels[fmt][v] ?? "?" }
        : String(v);
    }
    return out;
  }
}
/** Adds `{ [name]: items }` under `key`, a list of one as the item alone.
 * @param {Built} out @param {string} key @param {string} name @param {unknown[]} items */
export function group(out, key, name, items) {
  if (items.length) append(out, key, { [name]: singleton(items) });
}
