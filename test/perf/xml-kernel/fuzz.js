// The kernel against extractor/xml.js on made-up and spoiled files: wherever
// the kernel is sure, the parser must succeed and agree, element for element
// and in what game-audio-xml.js makes of them; and the words it finds must
// always be the expressions' (discovery.js).
//
//   node test/perf/xml-kernel/fuzz.js [count] [install folder]
//
// Made-up files are drawn from a small grammar with the awkward parts XML
// allows (entities, comments, CDATA, duplicate and padded attributes, no-break
// spaces, a BOM, PIs, a second root, unclosed and mismatched tags), as text
// and as CryXML. Each is then spoiled: cut short, bytes flipped, a token put
// in. With an install, real files from it are spoiled the same way.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { xml } from "../../../extractor/xml.js";
import { declaredNames, triggerEvents, referencedFiles } from "../../../extractor/game-audio-xml.js";
import { xmlKernel, pruned } from "./kernel.js";
import { WORDS, TAGS } from "./words.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const kernel = xmlKernel(readFileSync(path.join(here, "kernel.wasm")), { words: WORDS, tags: TAGS });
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
const NAMES = [...TAGS, "Other", "a", "ATLTriggers", "wwiseevent", "x:y"];
const VALUES = ["Play_Music", "", "music", "Jukebox_1", "a b", " pad", "pad ", " nbsp", "nbsp ", "é", "x&amp;y", "x&lt;y", "1>2", "tab\there", "line\nbreak", " em", "__proto__"];
const ATTRS = ["wwise_name", "atl_name", "path", "name", "__proto__", "x"];
function element(depth) {
  const tag = pick(NAMES);
  const node = { tag, attrs: {}, children: [], text: "" };
  for (let n = Math.floor(random() * 3); n > 0; n--) node.attrs[pick(ATTRS)] = pick(VALUES);
  if (depth < 4) for (let n = Math.floor(random() * 4); n > 0; n--) node.children.push(element(depth + 1));
  if (random() < 0.2) node.text = pick(["text", " ", "music", "a>b", "é"]);
  return node;
}
function text(node) {
  const attrs = Object.entries(node.attrs).map(([k, v]) => {
    const quote = random() < 0.05 ? "'" : '"';
    const eq = random() < 0.05 ? " = " : "=";
    return pick([" ", "  ", "\n", "\t"]) + k + eq + quote + v + quote;
  });
  if (random() < 0.03 && attrs.length) attrs.push(attrs[0]);
  const inner = (random() < 0.05 ? "<!-- c -->" : "") + (random() < 0.03 ? "<![CDATA[x]]>" : "") + node.text + node.children.map(text).join("");
  if (!inner && random() < 0.5) return "<" + node.tag + attrs.join("") + pick(["/>", " />"]);
  return "<" + node.tag + attrs.join("") + ">" + inner + "</" + (random() < 0.02 ? "Other" : node.tag) + pick([">", " >"]);
}
function textDocument() {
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

const tally = { files: 0, sure: 0, differ: 0, wordsDiffer: 0 };
function check(bytes, label) {
  tally.files++;
  const t = bytes.toString("latin1");
  const groups = (/music|jukebox|soundtrack|piano/i.test(t) ? 1 : 0) + (/Wwise(?:State|Switch|Rtpc)/.test(t) ? 2 : 0);
  const found = kernel.scan(bytes, true);
  if (found.groups !== groups) {
    tally.wordsDiffer++;
    console.log("WORDS DIFFER", label, found.groups, groups);
  }
  if (!found.sure) return;
  tally.sure++;
  let full;
  try {
    full = xml(bytes);
  } catch (error) {
    tally.differ++;
    console.log("DIFFER, the parser failed:", label, error.message, JSON.stringify(t.slice(0, 300)));
    return;
  }
  const mine = found.root();
  if (shape(mine) !== shape(pruned(full, TAGS)) || uses(mine) !== uses(full)) {
    tally.differ++;
    console.log("DIFFER:", label, JSON.stringify(t.slice(0, 300)));
  }
}

const count = Number(process.argv[2] ?? 20000);
for (let i = 0; i < count; i++) {
  const doc = random() < 0.6 ? textDocument() : cryxml(element(0));
  check(doc, "made-up");
  check(spoil(doc), "made-up, spoiled");
}
if (process.argv[3]) {
  const { Archive, musicPath } = await import("../../../extractor/archive.js");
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
process.exitCode = tally.differ + tally.wordsDiffer ? 1 : 0;
