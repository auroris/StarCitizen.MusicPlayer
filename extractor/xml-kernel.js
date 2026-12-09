import wasm from "./xml-kernel-wasm.js";
import { declaredNames, triggerEvents, referencedFiles } from "./game-audio-xml.js";

// What the index reads of an XML file, from xml-kernel.c: which of the
// content words it holds and, for one to be parsed, only the elements asked
// for, as nodes as extractor/xml.js makes them ({ tag, attrs, children,
// text }).
//
//   const scanner = xmlScanner({ words, tags });   null without WebAssembly
//   const found = scanner.scan(bytes, parse);      parse: true, "found" (if
//                                                  any word was), or false
//     found.groups     which groups of words the file holds (a bit each)
//     found.root()     its elements as nodes under a root of tag "", or null
//                      when the kernel is not sure of the file: it is then
//                      for extractor/xml.js, which says what is wrong if
//                      anything is
//
// words: [{ word, group, anyCase }]; tags: the element names wanted.
//
// A wanted element under another wanted one that is not its parent hangs
// under a node of tag "" in between, so that a walk (elements() in xml.js)
// meets them in document order while only a direct child is a child. The
// nodes hold strings, not the file's bytes.
const SCRATCH = 512 * 1024;
const NOT_SURE = 1,
  PARSED = 0;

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
    // Out: a head and the records, never more numbers than the input has
    // bytes (an attribute is four numbers, and at least five bytes of text or
    // eight of a CryXML table). Short of room, the kernel is not sure.
    const wantCap = Math.max(1024, length + 16);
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
      const n = exports.scan(input, bytes.length, at.words, at.tags, at.out, cap, parse === true ? 2 : parse === "found" ? 1 : 0, at.scratch, SCRATCH);
      const out = new Uint32Array(memory.buffer, at.out, n).slice();
      const groups = out[0], status = out[1], cry = out[3] === 1;
      return {
        groups,
        parsed: status !== 2,
        sure: status === PARSED,
        cry,
        records: out.subarray(4),
        root: () => status === PARSED ? tree(bytes, out.subarray(4), out[2], cry, tags) : null,
      };
    },
  };
}

// The nodes of the records, under a root of tag "".
export function tree(bytes, records, count, cry, tags) {
  const root = { tag: "", attrs: {}, children: [], text: "" };
  const nodes = [];
  for (let r = 0, p = 0; r < count; r++) {
    const tag = records[p], ancestor = records[p + 1], direct = records[p + 2], n = records[p + 3];
    p += 4;
    const attrs = cry ? Object.create(null) : {};
    for (let a = 0; a < n; a++, p += 4)
      attrs[bytes.toString("utf8", records[p], records[p] + records[p + 1])] =
        bytes.toString("utf8", records[p + 2], records[p + 2] + records[p + 3]);
    const node = { tag: tags[tag], attrs, children: [], text: "" };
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
