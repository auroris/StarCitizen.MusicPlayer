export interface XmlNode { tag: string; attrs: Record<string, string>; children: XmlNode[]; text: string }

import { isCryXml, readCryXml } from "./cryxml.ts";
import { xmlScanner } from "./xml-kernel.ts";

// An XML file as a tree of { tag, attrs, children, text }: CryXML by
// cryxml.ts, text XML by xml-kernel.c, every element with its attributes and
// its first run of text. A text file that is not XML throws, saying what and
// where; so does one read without WebAssembly, which the kernel needs.
let scanner: ReturnType<typeof xmlScanner>;
const escape = (s: string) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export function xml(bytes: Buffer) {
  if (isCryXml(bytes)) return readCryXml(bytes);
  scanner ??= xmlScanner({ words: [], tags: [] });
  if (!scanner) throw Error("Reading XML needs WebAssembly, which this player does not have.");
  const found = scanner.scan(bytes, "all");
  if (found.error) throw Error(found.error);
  return found.root()!.children[0];
}
export function* elements(node: XmlNode): Generator<XmlNode> {
  yield node;
  for (const child of node.children) yield* elements(child);
}
export function serialize(node: XmlNode): string {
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
