import wasm from "./xml-kernel-wasm.js";
import { declaredNames, triggerEvents, referencedFiles } from "./game-audio-xml.js";

// An XML file read by xml-kernel.c: which of the content words it holds and,
// for one to be parsed, its elements as nodes ({ tag, attrs, children,
// text }): only those asked for (the index), or all of them, with their text
// (extractor/xml.js).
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
// under a node of tag "" in between, so that a walk (elements() in xml.js)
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
const NAMED = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
// Bytes the kernel marked ESCAPED, as XML reads them: line ends as one LF,
// and in an attribute value each tab and line end as a space; then the
// entities and character references.
function decode(text, value) {
  text = text.replace(/\r\n?/g, "\n");
  if (value) text = text.replace(/[\t\n]/g, " ");
  return text.replace(/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|(lt|gt|amp|quot|apos));/g, (_, hex, dec, name) =>
    name ? NAMED[name] : String.fromCodePoint(parseInt(hex ?? dec, hex ? 16 : 10)));
}

function table(entries, row) {
  const parts = [Uint8Array.of(entries.length), ...entries.map(row)];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, (at += p.length) - p.length);
  return out;
}
const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export function xmlScanner({ words, tags }) {
  if (typeof WebAssembly !== "object") return null;
  const bytes = Uint8Array.from(atob(wasm), (c) => c.charCodeAt(0));
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes), {});
  const memory = exports.memory;
  const wordTable = table(words, ({ word, group, anyCase }) => Uint8Array.of(word.length, anyCase ? 1 : 0, group, ...ascii(word)));
  const tagTable = table(tags, (tag) => Uint8Array.of(tag.length, ...ascii(tag)));
  const base = exports.heap();
  const at = { words: base, tags: base + wordTable.length };
  at.scratch = (at.tags + tagTable.length + 7) & ~7;
  at.out = at.scratch + SCRATCH;
  let cap = 0, input = 0;
  function room(length) {
    // Out: a head and the records, never more than two numbers for each
    // byte of the input (an element is eight numbers and at least four bytes,
    // "<a/>", or a CryXML node of 28; an attribute four numbers and at least
    // five bytes, or a CryXML pair of eight).
    const wantCap = Math.max(1024, 2 * length + 16);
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
    scan(bytes, parse) {
      room(bytes.length);
      new Uint8Array(memory.buffer).set(bytes, input);
      const mode = parse === "all" ? 3 : parse === true ? 2 : parse === "found" ? 1 : 0;
      const n = exports.scan(input, bytes.length, at.words, at.tags, at.out, cap, mode, at.scratch, SCRATCH);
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
export function tree(bytes, records, count, cry, tags, all = false) {
  const string = (at, length, value) => {
    const text = bytes.toString("utf8", at, at + (length & ~ESCAPED));
    return length & ESCAPED ? decode(text, value) : text;
  };
  const root = { tag: "", attrs: {}, children: [], text: "" };
  const nodes = [];
  for (let r = 0, p = 0; r < count; r++) {
    const tag = records[p], ancestor = records[p + 1], direct = records[p + 2], n = records[p + 7];
    const node = {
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

// The same pruning of a whole tree from extractor/xml.js, for comparing
// (test/xml-kernel.test.js, test/perf/xml-kernel/).
export function pruned(full, tags) {
  const wanted = new Set(tags);
  const root = { tag: "", attrs: {}, children: [], text: "" };
  (function walk(node, own, nearest) {
    let mine = null;
    if (wanted.has(node.tag)) {
      mine = { tag: node.tag, attrs: node.attrs, children: [], text: "" };
      const holder = own ?? nearest ?? root;
      if (own || holder === root) holder.children.push(mine);
      else holder.children.push({ tag: "", attrs: {}, children: [mine], text: "" });
    }
    for (const child of node.children) walk(child, mine, mine ?? nearest);
  })(full, null, null);
  return root;
}

// Why the kernel's elements (`root`) are not those of the parser's whole
// tree (`full`), or null when they are: the elements, attribute by attribute
// and whether their objects have a prototype, and what game-audio-xml.js
// makes of them, as discovery.js uses it.
export function sameElements(root, full, tags) {
  const shape = (node) => JSON.stringify(node, (key, value) =>
    key === "attrs" ? [Object.getPrototypeOf(value) === null, Object.entries(value)] : value);
  const uses = (node) => JSON.stringify({
    names: [...declaredNames(node)],
    triggers: [...triggerEvents(node)].map((row) => JSON.stringify(row.trigger) + JSON.stringify(row.event)),
    files: [...referencedFiles(node)],
  });
  if (shape(root) !== shape(pruned(full, tags))) return "the elements read";
  if (uses(root) !== uses(full)) return "the names, triggers or files they declare";
  return null;
}
