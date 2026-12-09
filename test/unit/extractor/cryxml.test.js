import assert from "node:assert/strict";
import test from "node:test";
import { readCryXml } from "../../../extractor/cryxml.ts";
import { xml, serialize } from "../../../extractor/xml.ts";

const document = '<root id="abc"><second></second><first>hello</first></root>';

function fixture() {
  const strings = Buffer.from("\0root\0first\0second\0id\0abc\0hello\0");
  const nodes = 44;
  const attrs = nodes + 3 * 28;
  const children = attrs + 8;
  const pool = children + 8;
  const bytes = Buffer.alloc(pool + strings.length);
  bytes.write("CryXmlB");
  [bytes.length, nodes, 3, attrs, 1, children, 2, pool, strings.length]
    .forEach((value, i) => bytes.writeUInt32LE(value, 8 + 4 * i));
  const offset = (word) => strings.indexOf(word + "\0");
  ["root", "first", "second"].forEach((tag, i) =>
    bytes.writeUInt32LE(offset(tag), nodes + 28 * i));
  bytes.writeUInt32LE(offset("hello"), nodes + 28 + 4);
  bytes.writeUInt16LE(1, nodes + 8);
  bytes.writeUInt16LE(2, nodes + 10);
  bytes.writeUInt32LE(offset("id"), attrs);
  bytes.writeUInt32LE(offset("abc"), attrs + 4);
  bytes.writeUInt32LE(2, children);
  bytes.writeUInt32LE(1, children + 4);
  strings.copy(bytes, pool);
  return bytes;
}

test("XML dispatch preserves attributes, text and child order in both formats", () => {
  for (const bytes of [fixture(), Buffer.from(document)])
    assert.equal(serialize(xml(bytes)), document);
});

test("CryXML reports an incomplete header", () => {
  assert.throws(() => readCryXml(fixture().subarray(0, 43)), /Invalid CryXML header/);
});

test("CryXML rejects tables extending beyond the document", () => {
  assert.throws(() => readCryXml(fixture().subarray(0, -1)), /Invalid CryXML table bounds/);
});

test("CryXML rejects an unterminated string", () => {
  const bytes = fixture();
  bytes[bytes.length - 1] = 65;
  assert.throws(() => readCryXml(bytes), /Invalid CryXML string/);
});

test("CryXML rejects a child reference back to the root", () => {
  const bytes = fixture();
  bytes.writeUInt32LE(0, bytes.readUInt32LE(28));
  assert.throws(() => readCryXml(bytes), /Invalid CryXML tree/);
});
