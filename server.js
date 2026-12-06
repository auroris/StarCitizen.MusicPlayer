import http from "node:http";
import { createReadStream } from "node:fs";
import { stat, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, "public");
if (!process.env.SC_MUSIC_CATALOG?.trim()) {
  console.error("Set SC_MUSIC_CATALOG to the exported folder containing catalog.json.");
  process.exit(1);
}
const catalog = path.resolve(process.env.SC_MUSIC_CATALOG);
const manifest = await stat(path.join(catalog, "catalog.json")).catch(() => null);
if (!manifest?.isFile()) {
  console.error("Expected catalog.json in " + catalog + ". Check SC_MUSIC_CATALOG.");
  process.exit(1);
}
const types = {
  ".wasm": "application/wasm",
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
};
const server = http.createServer(async (req, res) => {
  try {
    if (!["GET", "HEAD"].includes(req.method)) {
      res.writeHead(405).end();
      return;
    }
    const url = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
    const data = url.startsWith("/data/");
    const encoder = [
      "/encoder/ffmpeg-core.js",
      "/encoder/ffmpeg-core.wasm",
    ].includes(url);
    const base = await realpath(
      encoder
        ? path.join(root, "node_modules/@ffmpeg/core/dist/umd")
        : data
          ? catalog
          : publicDir,
    );
    const name = encoder
      ? path.basename(url)
      : data
        ? url.slice(6)
        : url.slice(1) || "index.html";
    if (
      data &&
      !/^(?:[\w-]+\.json|audio\/[\w-]+\.(?:flac|wav)|sources\/mods\/JukeboxMusic\/[\w-]+\.ogg)$/i.test(
        name,
      )
    )
      throw Error();
    const file = await realpath(path.resolve(base, name));
    if (!file.startsWith(base + path.sep)) throw Error();
    const info = await stat(file);
    if (!info.isFile()) throw Error();
    let start = 0,
      end = info.size - 1,
      status = 200;
    const headers = {
      "Content-Type":
        types[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Accept-Ranges": "bytes",
    };
    if (!data) {
      headers["Content-Security-Policy"] =
        name === "encode-worker.js"
          ? "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'"
          : "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self'; media-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
    }
    if (req.headers.range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (match && (match[1] || match[2])) {
        start = match[1]
          ? Number(match[1])
          : Math.max(0, info.size - Number(match[2]));
        end = match[1] && match[2] ? Math.min(end, Number(match[2])) : end;
      }
      if (
        !match ||
        !(match[1] || match[2]) ||
        start > end ||
        start >= info.size
      ) {
        res.writeHead(416, { "Content-Range": "bytes */" + info.size }).end();
        return;
      }
      status = 206;
      headers["Content-Range"] = `bytes ${start}-${end}/${info.size}`;
    }
    res.writeHead(status, { ...headers, "Content-Length": end - start + 1 });
    if (req.method === "HEAD" || !info.size) res.end();
    else {
      const stream = createReadStream(file, { start, end });
      res.on("close", () => stream.destroy());
      stream.on("error", () => res.destroy()).pipe(res);
    }
  } catch {
    if (!res.headersSent) res.writeHead(404);
    res.end();
  }
});
server.listen(Number(process.env.PORT || 4173), "127.0.0.1", () =>
  console.log(
    "Music player: http://127.0.0.1:" +
      server.address().port +
      "\nCatalog: " +
      catalog,
  ),
);
