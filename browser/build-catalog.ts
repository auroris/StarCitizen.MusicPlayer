import { CATALOG_VERSION } from "../src/catalog/catalog-format.ts";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { copySiteAssets } from "./site-assets.ts";
import { SITE_ORIGIN } from "./site-origin.ts";
import path from "node:path";
import { parseArgs } from "node:util";
import { bundleEncoder } from "./bundle-encoder.ts";
import { bundleDecoder } from "./bundle-decoder.ts";
import { writeSongPages } from "./song-pages.ts";

const { values } = parseArgs({ options: { catalog: { type: "string" }, origin: { type: "string" } } });
if (!values.catalog || !values.origin)
  throw Error("Usage: npm run build:catalog -- --catalog <export directory> --origin <public site origin>");
const site = new URL(values.origin);
if (!["https:", "http:"].includes(site.protocol) || site.username || site.password ||
    site.href !== site.origin + "/")
  throw Error("--origin must be an HTTP or HTTPS origin, such as https://music.example.com");

async function readCatalogFile(name: string) {
  if (typeof name !== "string" || !/^[\w-]+\.json$/i.test(name))
    throw Error("Invalid catalog JSON filename: " + name);
  return JSON.parse(await readFile(path.join(values.catalog!, name), "utf8"));
}
const manifest = await readCatalogFile("catalog.json");
if (manifest.version !== CATALOG_VERSION) throw Error("Unsupported catalog version. Export the catalog again.");
const fields = ["events", "media", "objects", "segments"];
if (manifest.gameSync) fields.push("gameSync");
const catalog = Object.fromEntries(await Promise.all(fields.map(async key =>
  [key, await readCatalogFile(manifest[key])])));

const out = "dist/catalog-site";
// Start empty, as build.js does: files a previous build left would be served.
// The export itself must not be what is emptied.
const inside = path.relative(path.resolve(out), path.resolve(values.catalog));
if (!inside.startsWith("..") && !path.isAbsolute(inside))
  throw Error("--catalog must not be inside " + out + ", which the build replaces");
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await copySiteAssets(out);
await bundleEncoder(out);
await bundleDecoder(out);
const html = (await readFile("public/index.html", "utf8"))
  .replace("<html ", "<html data-static-build ")
  .replaceAll(SITE_ORIGIN + "/", () => site.origin + "/");
await writeSongPages(out, html, catalog, site.origin);
await writeFile(path.join(out, "index.html"), html);
console.log("Generated exported-catalog player and song pages in " + out);
