import { XMLParser } from "fast-xml-parser";
const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseTagValue: false,
});
const escape = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export function xml(bytes) {
  if (bytes.toString("ascii", 0, 7) !== "CryXmlB") {
    function convert(entries) {
      return entries
        .filter((e) => !Object.keys(e)[0].startsWith("?") && !("#text" in e))
        .map((e) => {
          const tag = Object.keys(e)[0];
          return {
            tag,
            attrs: e[":@"] ?? {},
            children: convert(e[tag]),
            text: e[tag].find((x) => "#text" in x)?.["#text"] ?? "",
          };
        });
    }
    const root = convert(parser.parse(bytes))[0];
    if (!root) throw Error("XML document has no root element");
    return root;
  }
  const nodes = bytes.readUInt32LE(12),
    attrs = bytes.readUInt32LE(20),
    children = bytes.readUInt32LE(28),
    strings = bytes.readUInt32LE(36);
  const nodeCount = bytes.readUInt32LE(16), attrCount = bytes.readUInt32LE(24),
    childCount = bytes.readUInt32LE(32), stringSize = bytes.readUInt32LE(40);
  if (nodes + 28 * nodeCount > bytes.length || attrs + 8 * attrCount > bytes.length ||
      children + 4 * childCount > bytes.length || strings + stringSize > bytes.length)
    throw Error("Invalid CryXML table bounds");
  const visited = new Set();
  let remainingAttrs = attrCount;
  function string(i) {
    const end = bytes.indexOf(0, strings + i);
    if (end < 0 || end >= strings + stringSize) throw Error("Invalid CryXML string");
    return bytes.toString("utf8", strings + i, end);
  }
  function read(i, depth = 0) {
    if (i >= nodeCount || visited.has(i) || depth > 256 || visited.size >= 1000000)
      throw Error("Invalid CryXML tree");
    visited.add(i);
    const p = nodes + 28 * i,
      node = {
        tag: string(bytes.readUInt32LE(p)),
        text: string(bytes.readUInt32LE(p + 4)),
        attrs: Object.create(null),
        children: [],
      };
    remainingAttrs -= bytes.readUInt16LE(p + 8);
    if (remainingAttrs < 0 || bytes.readUInt16LE(p + 8) && bytes.readUInt32LE(p + 16) + bytes.readUInt16LE(p + 8) > attrCount ||
        bytes.readUInt16LE(p + 10) && bytes.readUInt32LE(p + 20) + bytes.readUInt16LE(p + 10) > childCount)
      throw Error("Invalid CryXML node bounds");
    for (let j = 0; j < bytes.readUInt16LE(p + 8); j++) {
      const a = attrs + (bytes.readUInt32LE(p + 16) + j) * 8;
      node.attrs[string(bytes.readUInt32LE(a))] = string(
        bytes.readUInt32LE(a + 4),
      );
    }
    for (let j = 0; j < bytes.readUInt16LE(p + 10); j++)
      node.children.push(
        read(
          bytes.readUInt32LE(children + 4 * (bytes.readUInt32LE(p + 20) + j)), depth + 1,
        ),
      );
    return node;
  }
  return read(0);
}
export function* elements(node) {
  yield node;
  for (const child of node.children) yield* elements(child);
}
export function serialize(node) {
  const attrs = Object.entries(node.attrs)
    .map(([k, v]) => " " + k + '="' + escape(v) + '"')
    .join("");
  return (
    "<" +
    node.tag +
    attrs +
    ">" +
    escape(node.text) +
    node.children.map(serialize).join("") +
    "</" +
    node.tag +
    ">"
  );
}
