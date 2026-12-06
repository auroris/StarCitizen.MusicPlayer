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
  function string(i) {
    const end = bytes.indexOf(0, strings + i);
    if (end < 0) throw Error("Invalid CryXML string");
    return bytes.toString("utf8", strings + i, end);
  }
  function read(i) {
    const p = nodes + 28 * i,
      node = {
        tag: string(bytes.readUInt32LE(p)),
        text: string(bytes.readUInt32LE(p + 4)),
        attrs: {},
        children: [],
      };
    for (let j = 0; j < bytes.readUInt16LE(p + 8); j++) {
      const a = attrs + (bytes.readUInt32LE(p + 16) + j) * 8;
      node.attrs[string(bytes.readUInt32LE(a))] = string(
        bytes.readUInt32LE(a + 4),
      );
    }
    for (let j = 0; j < bytes.readUInt16LE(p + 10); j++)
      node.children.push(
        read(
          bytes.readUInt32LE(children + 4 * (bytes.readUInt32LE(p + 20) + j)),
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
