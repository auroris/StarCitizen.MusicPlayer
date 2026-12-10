import test from "node:test";
import assert from "node:assert/strict";
import { xmlScanner } from "../../../extractor/xml-kernel.ts";
import { XML_WORDS } from "../../../extractor/discovery.ts";
import { READ_ELEMENTS, declaredNames, triggerEvents, referencedFiles } from "../../../extractor/game-audio-xml.ts";
import { xml } from "../../../extractor/xml.ts";
import { judge, oracleXml, pruned } from "../../../extractor/xml-oracle.ts";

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
  const full = oracleXml(bytes);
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

test("entities, references, comments, CDATA and either quote are read as the parser reads them", () => {
  for (const doc of [
    "<r>x&amp;y<WwiseFile wwise_name=\"a&amp;b &lt;c&gt; &quot;d&quot; &apos;e&apos;\"/></r>",
    "<r><WwiseFile wwise_name=\"&#77;&#x75;sic &#x1F3B5;\"/></r>",
    "<r><!-- a comment, with <tags> in it --><WwiseFile wwise_name=\"a\"/><![CDATA[<x>&]]></r>",
    "<!-- before --><?xml version=\"1.0\"?><r><WwiseFile wwise_name='single'/></r><!-- after -->\n",
    "<r><WwiseFile wwise_name = \"spaced\" /></r>",
    "<r><ATLTrigger toString=\"1\" atl_name=\"t\"><WwiseEvent wwise_name=\"e\"/></ATLTrigger></r>",
    "<r>" + "<a>".repeat(200) + "<WwiseFile wwise_name=\"deep\"/>" + "</a>".repeat(200) + "</r>",
    "<r><WwiseFile wwise_name=\"é and ünïcödé\"/></r>",
  ]) {
    const found = scanner.scan(Buffer.from(doc), true);
    assert.equal(found.error, null, doc);
    const root = found.root();
    // Names the parser renames, and depths it refuses, it may disagree on.
    assert.equal([...referencedFiles(root)].length + [...triggerEvents(root)].length, 1, doc);
    // fast-xml-parser leaves character references as they are, where XML
    // reads them as the characters they stand for.
    if (!/toString|<a>|&#/.test(doc)) assert.ok(agrees(Buffer.from(doc)), doc);
  }
  const [name] = referencedFiles(scanner.scan(Buffer.from(
    "<r><WwiseFile wwise_name=\"a&amp;b &lt;c&gt; &#77;\tline\r\nend\"/></r>"), true).root());
  assert.equal(name, "a&b <c> M line end");
});

test("a text file that is not XML is an error, saying what", () => {
  const wrong = {
    "<r><a></b></r>": /closing tag of another element/,
    "<r><a>": /ends inside something/,
    "<r/><r/>": /outside the root/,
    "<r/>text": /outside the root/,
    "text<r/>": /outside the root/,
    "<!DOCTYPE r><r/>": /DOCTYPE/,
    "<r>&nope;</r>": /no entity/,
    "<r a=\"&#0;\"/>": /no entity/,
    "<r a=\"x\" a=\"y\"/>": /twice/,
    "<r a=x/>": /without quotes/,
    "<r a=\"<\"/>": /without quotes, or with </,
    "<r><!-- open": /ends inside something/,
    "<r><![CDATA[ open": /ends inside something/,
    "<1r/>": /name missing/,
    "": /no root element/,
    "<?xml version=\"1.0\"?>": /no root element/,
    ["<r>" + "<a>".repeat(1100) + "</a>".repeat(1100) + "</r>"]: /nested too deep/,
  };
  for (const [doc, why] of Object.entries(wrong)) {
    const found = scanner.scan(Buffer.from(doc), true);
    assert.match(found.error ?? "", why, doc.slice(0, 40));
    assert.equal(typeof found.errorAt, "number");
    assert.equal(found.root(), null);
    assert.throws(() => xml(Buffer.from(doc)), why);
  }
});

test("xml() reads every element, its attributes and its text, without fast-xml-parser", () => {
  const doc = "<root id=\"abc\"><second></second><first>hello &amp; more</first><!-- c --><third a='1'/></root>";
  const tree = xml(Buffer.from(doc));
  assert.equal(tree.tag, "root");
  assert.deepEqual(tree.attrs, { id: "abc" });
  assert.deepEqual(tree.children.map((c) => [c.tag, c.text, c.attrs]), [["second", "", {}], ["first", "hello & more", {}], ["third", "", { a: "1" }]]);
  assert.deepEqual(tree, oracleXml(Buffer.from(doc)));
});

test("CryXML the reader refuses is cryxml.js's to say, never the kernel's", () => {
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
  const { looker } = await import("../../../extractor/discovery.ts");
  const bytes = Buffer.from(TRIGGERS);
  // Agreeing, as the real kernel does.
  const real = looker(undefined, { verify: judge })(bytes, false, "Data/Libs/GameAudio/a.xml");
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
  assert.throws(() => looker(undefined, { verify: judge, scanner: lost })(bytes, false, "Data/Libs/GameAudio/a.xml"),
    /The XML kernel and the parser differ on Data\/Libs\/GameAudio\/a\.xml: the elements read/);
  const deaf = lying(() => ({ groups: 0 }));
  assert.throws(() => looker(undefined, { verify: judge, scanner: deaf })(bytes, false, "b.xml"), /differ on b\.xml: the words found/);
  // Not verifying, the same kernel is taken at its word.
  assert.equal(looker(undefined, { scanner: deaf })(bytes, false, "b.xml").musical, false);
});

test("text line endings and leading zeroes in character references follow XML rules", () => {
  const root = xml(Buffer.from("<r>a\r\nb&#x000000000041;</r>"));
  assert.equal(root.text, "a\nbA");
});
