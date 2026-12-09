// The XML kernel on made-up and spoiled files, which must always come back,
// with records that are whole and point only inside the file, and with the
// words the expressions find (discovery.js). Where it reads a file, it is
// also compared with fast-xml-parser (xml-oracle.js), and where they differ
// it is counted, not failed: the two read some things differently by design
// (character references, names the parser renames, deep nesting). On the
// game's real files, test/perf/xml-kernel/differential.js allows no
// difference at all.
//
//   node test/perf/xml-kernel/fuzz.js [count] [install folder]
//
// Made-up files are drawn from a small grammar with the awkward parts XML
// allows (entities, comments, CDATA, duplicate and padded attributes, no-break
// spaces, a BOM, PIs, a second root, unclosed and mismatched tags), as text
// and as CryXML. Each is then spoiled: cut short, bytes flipped, a token put
// in. With an install, real files from it are spoiled the same way.
import { oracleXml as xml, pruned } from "../../../extractor/xml-oracle.ts";
import { declaredNames, triggerEvents, referencedFiles } from "../../../extractor/game-audio-xml.ts";
import { xmlScanner } from "../../../extractor/xml-kernel.ts";
import { XML_WORDS as WORDS } from "../../../extractor/discovery.ts";
import { READ_ELEMENTS as TAGS } from "../../../extractor/game-audio-xml.ts";

const kernel = xmlScanner({ words: WORDS, tags: TAGS });
let seed = 12345;
const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
const pick = (list) => list[Math.floor(random() * list.length)];

const shape = (node) => JSON.stringify(node, (key, value) =>
  key === "attrs" ? [Object.getPrototypeOf(value) === null, Object.entries(value)] : value);
const uses = (root) => JSON.stringify({
  names: [...declaredNames(root)],
  triggers: [...triggerEvents(root)].map((row) => JSON.stringify(row.trigger) + JSON.stringify(row.event)),
  files: [...referencedFiles(root)],
});

// ── Made-up documents ──────────────────────────────────────────────────────
// Names the parser treats specially (fast-xml-parser's util.js and what
// every object has), as element and attribute names.
const RESERVED = [...Object.getOwnPropertyNames(Object.prototype), "__proto__", "constructor", "prototype",
  "hasOwnProperty", "toString", "valueOf", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
  "__x", "_x", "ToString", "prototypes"];
const NAMES = [...TAGS, "Other", "a", "ATLTriggers", "wwiseevent", "x:y"];
// How often a document draws one, which varies by document: often, so that
// some are refused by the parser; seldom, so that some are otherwise plain.
let reservedRate = 0.05;
const name = (list) => (random() < reservedRate ? pick(RESERVED) : pick(list));
// Mostly plain values, so that most documents are ones the kernel is sure of;
// now and then an awkward one.
const PLAIN = ["Play_Music", "", "music", "Jukebox_1", "a b", "é", "Mus_Combat", "x.y", "__proto__", "constructor"];
const AWKWARD = [" pad", "pad ", "\u00a0nbsp", "nbsp\u00a0", "x&amp;y", "x&lt;y", "1>2", "tab\there", "line\nbreak", "\u2003em"];
const value = () => (random() < 0.03 ? pick(AWKWARD) : pick(PLAIN));
const ATTRS = ["wwise_name", "atl_name", "path", "name", "__proto__", "x"];
function element(depth) {
  const tag = name(NAMES);
  const node = { tag, attrs: Object.create(null), children: [], text: "" };
  for (let n = Math.floor(random() * 3); n > 0; n--) node.attrs[name(ATTRS)] = value();
  // A name the parser renames, on an element whose attributes are read.
  if (TAGS.includes(tag) && random() < 0.1) node.attrs[pick(["toString", "valueOf", "hasOwnProperty", "__lookupGetter__"])] = value();
  if (depth < 4) for (let n = Math.floor(random() * 4); n > 0; n--) node.children.push(element(depth + 1));
  if (random() < 0.2) node.text = pick(["text", " ", "music", "a>b", "é", "x&amp;y"]);
  return node;
}
function text(node) {
  const attrs = Object.entries(node.attrs).map(([k, v]) => {
    const quote = random() < 0.01 ? "'" : '"';
    const eq = random() < 0.01 ? " = " : "=";
    return pick([" ", "  ", "\n", "\t"]) + k + eq + quote + v + quote;
  });
  if (random() < 0.01 && attrs.length) attrs.push(attrs[0]);
  const inner = (random() < 0.01 ? "<!-- c -->" : "") + (random() < 0.01 ? "<![CDATA[x]]>" : "") + node.text + node.children.map(text).join("");
  if (!inner && random() < 0.5) return "<" + node.tag + attrs.join("") + pick(["/>", " />"]);
  return "<" + node.tag + attrs.join("") + ">" + inner + "</" + (random() < 0.01 ? "Other" : node.tag) + pick([">", " >"]);
}
// Elements nested 90 to 300 deep, with wanted ones on the way down.
function deep() {
  const root = { tag: "Other", attrs: {}, children: [], text: "" };
  let at = root;
  for (let d = 90 + Math.floor(random() * 211); d > 0; d--) {
    const child = { tag: random() < 0.1 ? pick(TAGS) : "a", attrs: random() < 0.2 ? { wwise_name: "x" } : {}, children: [], text: "" };
    at.children.push(child);
    at = child;
  }
  return root;
}
// The same without anything awkward, so that the depth alone decides.
const plain = (node) => "<" + node.tag + Object.entries(node.attrs).map(([k, v]) => " " + k + '="' + v + '"').join("") +
  (node.children.length ? ">" + node.children.map(plain).join("") + "</" + node.tag + ">" : "/>");
function textDocument() {
  if (random() < 0.05) return Buffer.from(plain(deep()));
  let doc = (random() < 0.5 ? "﻿" : "") + (random() < 0.5 ? '<?xml version="1.0" encoding="utf-8"?>\n' : "") + text(element(0));
  if (random() < 0.05) doc += text(element(0));
  if (random() < 0.05) doc += "trailing";
  return Buffer.from(doc, random() < 0.1 ? "latin1" : "utf8");
}
// CryXML of a tree, laid out as the game's are.
function cryxml(root) {
  const nodes = [], attrs = [], children = [], pool = [];
  const strings = new Map();
  let size = 0;
  const string = (s) => {
    if (!strings.has(s)) {
      const b = Buffer.from(s + "\0");
      strings.set(s, size);
      pool.push(b);
      size += b.length;
    }
    return strings.get(s);
  };
  (function add(node) {
    const index = nodes.length;
    const row = { tag: string(node.tag), text: string(node.text), attrs: Object.entries(node.attrs), first: attrs.length, kids: [] };
    nodes.push(row);
    for (const [k, v] of row.attrs) attrs.push([string(k), string(v)]);
    for (const child of node.children) row.kids.push(add(child));
    return index;
  })(root);
  for (const row of nodes) (row.firstChild = children.length), children.push(...row.kids);
  const at = { nodes: 44 };
  at.attrs = at.nodes + 28 * nodes.length;
  at.children = at.attrs + 8 * attrs.length;
  at.strings = at.children + 4 * children.length;
  const bytes = Buffer.alloc(at.strings + size);
  bytes.write("CryXmlB");
  [bytes.length, at.nodes, nodes.length, at.attrs, attrs.length, at.children, children.length, at.strings, size]
    .forEach((v, i) => bytes.writeUInt32LE(v, 8 + 4 * i));
  nodes.forEach((row, i) => {
    const p = at.nodes + 28 * i;
    bytes.writeUInt32LE(row.tag, p);
    bytes.writeUInt32LE(row.text, p + 4);
    bytes.writeUInt16LE(row.attrs.length, p + 8);
    bytes.writeUInt16LE(row.kids.length, p + 10);
    bytes.writeUInt32LE(row.first, p + 16);
    bytes.writeUInt32LE(row.firstChild, p + 20);
  });
  attrs.forEach(([k, v], i) => (bytes.writeUInt32LE(k, at.attrs + 8 * i), bytes.writeUInt32LE(v, at.attrs + 8 * i + 4)));
  children.forEach((c, i) => bytes.writeUInt32LE(c, at.children + 4 * i));
  Buffer.concat(pool).copy(bytes, at.strings);
  return bytes;
}
// ── Spoiling ───────────────────────────────────────────────────────────────
const TOKENS = ["&amp;", "<!--", "<![CDATA[", "<!DOCTYPE x>", "<?pi?>", " ", "</a>", "<", ">", '"', "'", "\0", "\xff", "music", "WwiseState"];
function spoil(bytes) {
  const b = Buffer.from(bytes);
  switch (Math.floor(random() * 4)) {
    case 0: return b.subarray(0, Math.floor(random() * b.length));
    case 1: {
      for (let n = 1 + Math.floor(random() * 3); n > 0; n--) b[Math.floor(random() * b.length)] = Math.floor(random() * 256);
      return b;
    }
    case 2: {
      const at = Math.floor(random() * b.length);
      return Buffer.concat([b.subarray(0, at), Buffer.from(pick(TOKENS)), b.subarray(at)]);
    }
    default: return b;
  }
}

const tally = { files: 0, sure: 0, sureText: 0, differ: 0, wordsDiffer: 0, broken: 0 };
// How many records the numbers hold, walked as the kernel lays them out.
function countOf(r) {
  let k = 0;
  for (let p = 0; p + 8 <= r.length; k++) p += 8 + 4 * r[p + 7];
  return k;
}
function check(bytes, label) {
  tally.files++;
  const t = bytes.toString("latin1");
  const groups = (/music|jukebox|soundtrack|piano/i.test(t) ? 1 : 0) + (/Wwise(?:State|Switch|Rtpc)/.test(t) ? 2 : 0);
  for (const mode of [true, "all"]) {
    const found = kernel.scan(bytes, mode);
    if (found.groups !== groups) {
      tally.wordsDiffer++;
      console.log("WORDS DIFFER", label, found.groups, groups);
    }
    if (!found.sure) continue;
    // Whole records, inside the file, each ancestor an earlier record.
    const r = found.records, count = r.length && found.root() ? countOf(r) : 0;
    for (let k = 0, p = 0; k < count; k++) {
      const ok = (at, length) => at + (length & 0x7fffffff) <= bytes.length;
      if ((r[p + 1] !== 0xffffffff && r[p + 1] >= k) || !ok(r[p + 3], r[p + 4]) || !ok(r[p + 5], r[p + 6])) tally.broken++;
      const n = r[p + 7];
      p += 8;
      for (let a = 0; a < n; a++, p += 4) if (!ok(r[p], r[p + 1]) || !ok(r[p + 2], r[p + 3])) tally.broken++;
      if (p > r.length) tally.broken++;
    }
    if (mode !== true) continue;
    tally.sure++;
    if (!found.cry) tally.sureText++;
    let full;
    try {
      full = xml(bytes);
    } catch {
      tally.differ++;
      continue;
    }
    const mine = found.root();
    if (shape(mine) !== shape(pruned(full, TAGS)) || uses(mine) !== uses(full)) tally.differ++;
  }
}

// Cases the parser treats specially, every run.
const TARGETED = [
  '<r><constructor/><WwiseFile wwise_name="x"/></r>',
  '<r><prototype/><WwiseFile wwise_name="x"/></r>',
  '<r><a constructor="1"/><WwiseFile wwise_name="x"/></r>',
  '<ATLTrigger toString="1"><WwiseEvent wwise_name="x"/></ATLTrigger>',
  '<r><ATLTrigger valueOf="1" hasOwnProperty="2" __lookupGetter__="3"><WwiseEvent wwise_name="x"/></ATLTrigger></r>',
  '<r><toString><WwiseFile wwise_name="x"/></toString></r>',
  ...[99, 100, 101, 150, 257].map((d) => '<r>' + '<a>'.repeat(d) + '<WwiseFile wwise_name="x"/>' + '</a>'.repeat(d) + '</r>'),
];
for (const doc of TARGETED) check(Buffer.from(doc), "targeted");

const count = Number(process.argv[2] ?? 20000);
for (let i = 0; i < count; i++) {
  reservedRate = random() * 0.1;
  const doc = random() < 0.6 ? textDocument() : cryxml(random() < 0.05 ? deep() : element(0));
  check(doc, "made-up");
  check(spoil(doc), "made-up, spoiled");
}
if (process.argv[3]) {
  const { Archive, musicPath } = await import("../../../extractor/archive.ts");
  const archive = new Archive(process.argv[3], musicPath);
  const { named = archive.files } = archive.files;
  const files = [...named.keys()].filter((x) => /gameaudio\/.*\.xml$/i.test(x));
  for (let i = 0; i < Math.min(count, 4000); i++) {
    const bytes = archive.read(pick(files));
    check(spoil(bytes), "real, spoiled");
  }
  archive.close();
}
console.log(JSON.stringify(tally));
process.exitCode = tally.broken + tally.wordsDiffer ? 1 : 0;
