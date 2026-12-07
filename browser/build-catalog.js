import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { bundleEncoder } from "./bundle-encoder.js";
import { bundleDecoder } from "./bundle-decoder.js";
import { writeSongPages } from "./song-pages.js";

const { values } = parseArgs({ options: { catalog: { type: "string" }, origin: { type: "string" } } });
if (!values.catalog || !values.origin)
  throw Error("Usage: npm run build:catalog -- --catalog <export directory> --origin <public site origin>");
const site = new URL(values.origin);
if (!["https:", "http:"].includes(site.protocol) || site.username || site.password ||
    site.href !== site.origin + "/")
  throw Error("--origin must be an HTTP or HTTPS origin, such as https://music.example.com");

async function readCatalogFile(name) {
  if (typeof name !== "string" || !/^[\w-]+\.json$/i.test(name))
    throw Error("Invalid catalog JSON filename: " + name);
  return JSON.parse(await readFile(path.join(values.catalog, name), "utf8"));
}
const manifest = await readCatalogFile("catalog.json");
const fields = ["events", "media", "objects", "segments"];
if (manifest.gameSync) fields.push("gameSync");
const catalog = Object.fromEntries(await Promise.all(fields.map(async key =>
  [key, await readCatalogFile(manifest[key])])));

const out = "dist/catalog-site";
await mkdir(out, { recursive: true });
await cp("public", out, { recursive: true,
  filter: source => !["data", "encoder", "decoder"].includes(path.relative("public", source)) });
await bundleEncoder(out);
await bundleDecoder(out);
const html = (await readFile("public/index.html", "utf8"))
  .replace("<html ", "<html data-static-build ")
  .replaceAll("https://scmusic.auroris.net/", () => site.origin + "/");
await writeSongPages(out, html, catalog, site.origin);
await writeFile(path.join(out, "index.html"), html);
console.log("Generated exported-catalog player and song pages in " + out);
