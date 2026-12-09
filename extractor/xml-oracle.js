// The XML parser the players used before xml-kernel.c read their XML, kept
// as the judge of it: test/perf/xml-kernel/differential.js and fuzz.js
// compare the two on real and made-up files, and `npm run extract --
// --snapshot` reads every file the index parses both ways (discovery.js,
// looker). fast-xml-parser is a development dependency: nothing the players
// run imports this.
import { isCryXml, readCryXml } from "./cryxml.js";
import { XMLParser } from "fast-xml-parser";
const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseTagValue: false,
});
export function oracleXml(bytes) {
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
