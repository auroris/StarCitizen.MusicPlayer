// Serves the built web player (dist/web) for the browser tests, as Cloudflare
// Pages would: files by path, a folder by its index.html, and the headers of
// browser/pages-headers applied to every answer.
import http from "node:http";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { isEntryPoint } from "../../extractor/entry-point.ts";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png",
  ".gz": "application/gzip", ".webmanifest": "application/manifest+json",
};
// The "/*" block of _headers: what every answer carries.
function siteHeaders(site) {
  const file = path.join(site, "_headers");
  if (!existsSync(file)) return {};
  const headers = {};
  let inAll = false;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) { inAll = line.trim() === "/*"; continue; }
    if (!inAll) continue;
    const at = line.indexOf(":");
    if (at > 0) headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return headers;
}
export function createSiteServer(directory = "dist/web") {
  const site = path.resolve(directory);
  const common = siteHeaders(site);
  return http.createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    let file = path.join(site, decodeURIComponent(url.pathname));
    if (file !== site && !file.startsWith(site + path.sep)) return response.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!existsSync(file)) {
      // Pages answers an unknown path with the player itself.
      file = path.join(site, "index.html");
    }
    response.writeHead(200, { ...common, "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
    createReadStream(file).pipe(response);
  });
}

if (isEntryPoint(import.meta.url)) {
  const { values } = parseArgs({ options: { port: { type: "string", default: "4280" }, site: { type: "string", default: "dist/web" } } });
  createSiteServer(values.site).listen(Number(values.port), "127.0.0.1");
}
