import test from "node:test";
import assert from "node:assert/strict";
import { xmlScanner, pruned } from "../extractor/xml-kernel.js";
import { XML_WORDS } from "../extractor/discovery.js";
import { READ_ELEMENTS, declaredNames, triggerEvents, referencedFiles } from "../extractor/game-audio-xml.js";
import { xml } from "../extractor/xml.js";

// The kernel against extractor/xml.js and the scan's expressions. The real
// archives' every XML file and a fuzzer are in test/perf/xml-kernel/; these
// are the cases each rule is there for.
const scanner = xmlScanner({ words: XML_WORDS, tags: READ_ELEMENTS });
const shape = (node) => JSON.stringify(node, (key, value) =>
  key === "attrs" ? [Object.getPrototypeOf(value) === null, Object.entries(value)] : value);
const uses = (root) => JSON.stringify({
  names: [...declaredNames(root)],
  triggers: [...triggerEvents(root)].map((row) => JSON.stringify(row.trigger) + JSON.stringify(row.event)),
  files: [...referencedFiles(root)],
});
// The kernel's elements, which must be the parser's; or null where it is not
// sure.
function agrees(bytes) {
  const root = scanner.scan(bytes, true).root();
  if (!root) return null;
  const full = xml(bytes);
  assert.equal(shape(root), shape(pruned(full, READ_ELEMENTS)));
  assert.equal(uses(root), uses(full));
  return root;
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
    const row = { tag: string(node.tag), text: string(node.text ?? ""), attrs: Object.entries(node.attrs ?? {}), first: attrs.length, kids: [] };
    nodes.push(row);
    for (const [k, v] of row.attrs) attrs.push([string(k), string(v)]);
    for (const child of node.children ?? []) row.kids.push(add(child));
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

const TRIGGERS = `<ATLConfig><AudioTriggers>
  <ATLTrigger atl_name="Play_Music" path="music/a"><WwiseEvent wwise_name="Mus_Play"/><Other><WwiseEvent wwise_name="deeper"/></Other></ATLTrigger>
  <Group><WwiseState wwise_name="Calm"/><WwiseSwitch wwise_name="Combat">é text</WwiseSwitch><WwiseValue wwise_name=""/></Group>
  <WwiseFile wwise_name="MUS_Bank.bnk"/>
</AudioTriggers></ATLConfig>`;

test("the elements read are the parser's, for text XML and CryXML", () => {
  const text = agrees(Buffer.from("﻿<?xml version=\"1.0\"?>\n" + TRIGGERS));
  assert.ok(text);
  // A WwiseEvent that is not the trigger's own child is no event of it, but
  // still met in order.
  assert.deepEqual([...triggerEvents(text)].map(({ event }) => event.wwise_name), ["Mus_Play"]);
  assert.deepEqual(text.children.map((child) => child.tag), ["ATLTrigger", "WwiseState", "WwiseSwitch", "WwiseValue", "WwiseFile"]);
  assert.deepEqual(text.children[0].children.map((child) => child.tag), ["WwiseEvent", ""]);
  const tree = (node) => ({ tag: node.tag, attrs: node.attrs, children: node.children.map(tree), text: node.text });
  const cry = agrees(cryxml(tree(xml(Buffer.from(TRIGGERS)))));
  assert.ok(cry);
  assert.equal(Object.getPrototypeOf(cry.children[0].attrs), null);
  assert.equal(Object.getPrototypeOf(text.children[0].attrs), Object.prototype);
});

test("the words found are the expressions' over every byte around them", () => {
  const groups = (bytes) => {
    const t = bytes.toString("latin1");
    return (/music|jukebox|soundtrack|piano/i.test(t) ? 1 : 0) + (/Wwise(?:State|Switch|Rtpc)/.test(t) ? 2 : 0);
  };
  const flips = (word) => [word, word.toUpperCase(), word[0].toUpperCase() + word.slice(1), word.replace(/./, (c) => String.fromCharCode(c.charCodeAt(0) ^ 32))];
  for (const { word } of XML_WORDS)
    for (const spelled of [...flips(word), word.slice(0, -1)])
      for (let b = 0; b < 256; b++) {
        const bytes = Buffer.concat([Buffer.of(b), Buffer.from(spelled, "latin1"), Buffer.of(b)]);
        assert.equal(scanner.scan(bytes, false).groups, groups(bytes), JSON.stringify([spelled, b]));
        // A letter of the word swapped for any byte.
        const changed = Buffer.from(spelled, "latin1");
        changed[b % changed.length] = b;
        assert.equal(scanner.scan(changed, false).groups, groups(changed), JSON.stringify([spelled, b, "changed"]));
      }
  assert.equal(scanner.scan(Buffer.from(""), false).groups, 0);
});

test("a file outside the subset is the parser's, never the kernel's", () => {
  const notSure = [
    "<r>x&amp;y<WwiseFile wwise_name=\"a\"/></r>",
    "<r><WwiseFile wwise_name=\"a&amp;b\"/></r>",
    "<r><!-- c --><WwiseFile wwise_name=\"a\"/></r>",
    "<r><![CDATA[x]]></r>",
    "<!DOCTYPE r><r/>",
    "<r><?pi?></r>",
    "<r><WwiseFile wwise_name='a'/></r>",
    "<r><WwiseFile wwise_name = \"a\"/></r>",
    "<r><WwiseFile wwise_name=\" a\"/></r>",
    "<r><WwiseFile wwise_name=\"a \"/></r>",
    "<r><WwiseFile wwise_name=\"a\nb\"/></r>",
    "<r><WwiseFile wwise_name=\"a>b\"/></r>",
    "<r><WwiseFile wwise_name=\"a\" wwise_name=\"b\"/></r>",
    "<r><WwiseFile wwise_name/></r>",
    "<r><WwiseFile wwise_name=\"a\"/></r>",
    "<r><constructor/></r>",
    "<r><prototype/></r>",
    "<r><ATLTrigger toString=\"1\"/></r>",
    "<r><a __proto__=\"1\"/></r>",
    "<r><a __x=\"1\"/></r>",
    "<r><a></b></r>",
    "<r><a>",
    "<r/><r/>",
    "<r/>text",
    "text<r/>",
    "<r>" + "<a>".repeat(64) + "</a>".repeat(64) + "</r>",
    "",
    "CryXmlB",
  ];
  for (const doc of notSure) assert.equal(scanner.scan(Buffer.from(doc), true).root(), null, JSON.stringify(doc));
  // Just inside the limits.
  assert.ok(agrees(Buffer.from("<r>" + "<a>".repeat(62) + "<WwiseFile wwise_name=\"x\"/>" + "</a>".repeat(62) + "</r>")));
  assert.ok(agrees(Buffer.from("<r><WwiseFile wwise_name=\"a é b\" _x=\"1\" toStrin=\"2\"/></r>")));
});

test("CryXML the reader refuses is the parser's, never the kernel's", () => {
  const good = cryxml({ tag: "r", children: [{ tag: "WwiseFile", attrs: { wwise_name: "x" } }] });
  assert.ok(agrees(good));
  const spoiled = [
    good.subarray(0, 43),
    good.subarray(0, -1),
    (() => { const b = Buffer.from(good); b[b.length - 1] = 65; return b; })(),
    (() => { const b = Buffer.from(good); b.writeUInt32LE(0, b.readUInt32LE(28)); return b; })(),
    (() => { const b = Buffer.from(good); b.writeUInt16LE(9, 44 + 8); return b; })(),
  ];
  for (const bytes of spoiled) {
    assert.equal(scanner.scan(bytes, true).root(), null);
    assert.throws(() => xml(bytes));
  }
});

test("a file not asked to be parsed, or without the words, is not parsed", () => {
  const bytes = Buffer.from("<r><WwiseFile wwise_name=\"x\"/></r>");
  assert.equal(scanner.scan(bytes, false).root(), null);
  assert.equal(scanner.scan(bytes, "found").root(), null);
  assert.ok(scanner.scan(bytes, true).root());
  assert.ok(scanner.scan(Buffer.from("<r><WwiseState wwise_name=\"x\"/></r>"), "found").root());
});

test("verifying, a file where the kernel and the parser differ fails the index, naming it", async () => {
  const { looker } = await import("../extractor/discovery.js");
  const bytes = Buffer.from(TRIGGERS);
  // Agreeing, as the real kernel does.
  const real = looker(undefined, { verify: true })(bytes, false, "Data/Libs/GameAudio/a.xml");
  assert.ok(real.root);
  // A kernel that lost an attribute, and one that missed a word.
  const lying = (change) => ({
    scan(b, parse) {
      const found = scanner.scan(b, parse);
      return { ...found, ...change(found) };
    },
  });
  const lost = lying((found) => ({
    root() {
      const root = found.root();
      delete root.children[0].attrs.path;
      return root;
    },
  }));
  assert.throws(() => looker(undefined, { verify: true, scanner: lost })(bytes, false, "Data/Libs/GameAudio/a.xml"),
    /The XML kernel and the parser differ on Data\/Libs\/GameAudio\/a\.xml: the elements read/);
  const deaf = lying(() => ({ groups: 0 }));
  assert.throws(() => looker(undefined, { verify: true, scanner: deaf })(bytes, false, "b.xml"), /differ on b\.xml: the words found/);
  // Not verifying, the same kernel is taken at its word.
  assert.equal(looker(undefined, { scanner: deaf })(bytes, false, "b.xml").musical, false);
});
