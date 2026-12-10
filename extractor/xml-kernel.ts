interface ScanExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  heap(): number;
  scan(...args: number[]): number;
}
interface Word { word: string; group: number; anyCase: boolean }

import type { XmlNode } from "./xml.ts";

import wasm from "./xml-kernel-wasm.ts";

// An XML file read by xml-kernel.c: which of the content words it holds and,
// for one to be parsed, its elements as nodes ({ tag, attrs, children,
// text }): only those asked for (the index), or all of them, with their text
// (extractor/xml.ts).
//
//   const scanner = xmlScanner({ words, tags });   null without WebAssembly
//   const found = scanner.scan(bytes, parse);      parse: true, "found" (if
//                                                  any word was), "all"
//                                                  (every element), or false
//     found.groups     which groups of words the file holds (a bit each)
//     found.root()     its elements as nodes under a root of tag "", or null
//                      when it was not parsed, or is CryXML the kernel is not
//                      sure of (readCryXml then says what is wrong)
//     found.error      for a text file that is not XML, what is wrong, as a
//                      message (the same for every file wrong the same way,
//                      so that the skipped are counted together), and
//                      found.errorAt the byte where; null otherwise
//
// words: [{ word, group, anyCase }]; tags: the element names wanted.
//
// A wanted element under another wanted one that is not its parent hangs
// under a node of tag "" in between, so that a walk (elements() in xml.ts)
// meets them in document order while only a direct child is a child. The
// nodes hold strings, not the file's bytes.
const SCRATCH = 512 * 1024;
const PARSED = 0,
  ERROR = 3,
  ESCAPED = 0x80000000;
// What an ERROR was (E_ codes in xml-kernel.c).
const ERRORS = [, "the file ends inside something", "text or an element outside the root", "a name missing",
  "a broken tag", "an attribute value without quotes, or with <", "an attribute twice in one tag",
  "an & that is no entity", "a closing tag of another element", "a DOCTYPE", "elements nested too deep",
  "too much to read", "no root element"];
const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
// Bytes the kernel marked ESCAPED, as XML reads them: line ends as one LF,
// and in an attribute value each tab and line end as a space; then the
// entities and character references.
function decode(text: string, value: boolean) {
  text = text.replace(/\r\n?/g, "\n");
  if (value) text = text.replace(/[\t\n]/g, " ");
  return text.replace(/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|(lt|gt|amp|quot|apos));/g, (_, hex, dec, name) =>
    name ? NAMED[name] : String.fromCodePoint(parseInt(hex ?? dec, hex ? 16 : 10)));
}

function table<T>(entries: T[], row: (entry: T) => Uint8Array) {
  const parts = [Uint8Array.of(entries.length), ...entries.map(row)];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, (at += p.length) - p.length);
  return out;
}
const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export function xmlScanner({ words, tags }: { words: Word[]; tags: string[] }) {
  if (typeof WebAssembly !== "object") return null;
  const bytes = Uint8Array.from(atob(wasm), (c) => c.charCodeAt(0));
  const exports = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports as ScanExports;
  const memory = exports.memory;
  const wordTable = table(words, ({ word, group, anyCase }) => Uint8Array.of(word.length, anyCase ? 1 : 0, group, ...ascii(word)));
  const tagTable = table(tags, (tag) => Uint8Array.of(tag.length, ...ascii(tag)));
  const base = exports.heap();
  const at = { words: base, tags: base + wordTable.length, scratch: 0, out: 0 };
  at.scratch = (at.tags + tagTable.length + 7) & ~7;
  at.out = at.scratch + SCRATCH;
  let cap = 0, input = 0;
  function room(length: number, records = true) {
    // Out: a head and the records, never more than two numbers for each
    // byte of the input (an element is eight numbers and at least four bytes,
    // "<a/>", or a CryXML node of 28; an attribute four numbers and at least
    // five bytes, or a CryXML pair of eight).
    const wantCap = Math.max(1024, records ? 2 * length + 16 : 6);
    if (wantCap > cap || input + length > memory.buffer.byteLength) {
      cap = Math.max(cap, wantCap);
      input = at.out + cap * 4;
      const need = input + length - memory.buffer.byteLength;
      if (need > 0) memory.grow(Math.ceil(need / 65536));
      const heap = new Uint8Array(memory.buffer);
      heap.set(wordTable, at.words);
      heap.set(tagTable, at.tags);
    }
  }
  room(0);
  return {
    scan(bytes: Buffer, parse: boolean | "all" | "found") {
      room(bytes.length, parse === true || parse === "all");
      new Uint8Array(memory.buffer).set(bytes, input);
      const mode = parse === "all" ? 3 : parse === true ? 2 : parse === "found" ? 1 : 0;
      const scan = (parseMode: number) => exports.scan(input, bytes.length, at.words, at.tags, at.out, cap, parseMode, at.scratch, SCRATCH);
      let n = scan(parse === "found" ? 0 : mode);
      if (parse === "found" && new Uint32Array(memory.buffer, at.out, 1)[0]) {
        room(bytes.length);
        new Uint8Array(memory.buffer).set(bytes, input);
        n = scan(mode);
      }
      const out = new Uint32Array(memory.buffer, at.out, n).slice();
      const groups = out[0], status = out[1], cry = out[3] === 1;
      return {
        groups,
        parsed: status !== 2,
        sure: status === PARSED,
        cry,
        error: status === ERROR ? `Invalid XML: ${ERRORS[out[4]] ?? "unreadable"}` : null,
        errorAt: status === ERROR ? out[5] : null,
        records: out.subarray(6),
        root: () => status === PARSED ? tree(bytes, out.subarray(6), out[2], cry, tags, mode === 3) : null,
      };
    },
  };
}

// The nodes of the records, under a root of tag "". Their text only with
// `all`: the index reads none.
export function tree(bytes: Buffer, records: Uint32Array, count: number, cry: boolean, tags: string[], all = false) {
  const string = (at: number, length: number, value = false) => {
    const text = bytes.toString("utf8", at, at + (length & ~ESCAPED));
    return length & ESCAPED ? decode(text, value) : text;
  };
  const root: XmlNode = { tag: "", attrs: {}, children: [], text: "" };
  const nodes: XmlNode[] = [];
  for (let r = 0, p = 0; r < count; r++) {
    const tag = records[p], ancestor = records[p + 1], direct = records[p + 2], n = records[p + 7];
    const node: XmlNode = {
      tag: tag === 0xffffffff ? string(records[p + 3], records[p + 4]) : tags[tag],
      attrs: cry ? Object.create(null) : {},
      children: [],
      text: all && records[p + 6] ? string(records[p + 5], records[p + 6], false) : "",
    };
    p += 8;
    for (let a = 0; a < n; a++, p += 4)
      Object.defineProperty(node.attrs, string(records[p], records[p + 1]), {
        value: string(records[p + 2], records[p + 3], true), enumerable: true, writable: true, configurable: true,
      });
    nodes.push(node);
    const holder = ancestor === 0xffffffff ? root : nodes[ancestor];
    if (direct || holder === root) holder.children.push(node);
    else holder.children.push({ tag: "", attrs: {}, children: [node], text: "" });
  }
  return root;
}
