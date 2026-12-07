import { isCryXml, readCryXml } from "./cryxml.js";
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
  if (isCryXml(bytes)) return readCryXml(bytes);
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
