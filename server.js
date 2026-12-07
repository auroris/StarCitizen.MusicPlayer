import { DATA_CSP, NOSNIFF, SERVER_TYPES, cspFor, rangeResponse } from "./desktop/http-policy.cjs";
import { resolveServerRequest } from "./server-routes.js";
import http from "node:http";
import { createReadStream, realpathSync } from "node:fs";
import { stat, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const self = fileURLToPath(import.meta.url);
const defaultRoot = path.dirname(self);

export function createHandler({ catalog, root = defaultRoot }) {
  return async (req, res) => {
    try {
      const route = resolveServerRequest(
        { host: req.headers.host, method: req.method, url: req.url },
        { root, catalog },
      );
      if (route.status) {
        res.writeHead(route.status).end();
        return;
      }
      const base = await realpath(route.base);
      const file = await realpath(path.resolve(base, route.name));
      const relative = path.relative(base, file);
      if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw Error();
      const info = await stat(file);
      if (!info.isFile()) throw Error();
      const headers = {
        "Content-Type":
          SERVER_TYPES[path.extname(file).toLowerCase()] || "application/octet-stream",
        "Accept-Ranges": "bytes",
        ...NOSNIFF,
        "Content-Security-Policy": route.kind === "data" ? DATA_CSP : cspFor(route.name),
      };
      const range = rangeResponse(req.method, req.headers.range, info.size);
      Object.assign(headers, range.headers);
      if (range.status === 416) return res.writeHead(416, headers).end();
      res.writeHead(range.status, headers);
      if (req.method === "HEAD" || !info.size) res.end();
      else {
        const stream = createReadStream(file, { start: range.start, end: range.end });
        res.on("close", () => stream.destroy());
        stream.on("error", () => res.destroy()).pipe(res);
      }
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  };
}

export function createServer(options) {
  return http.createServer(createHandler(options));
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(self);
  } catch {
    return path.resolve(process.argv[1]) === self;
  }
}

if (isEntryPoint()) {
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
  const server = createServer({ catalog });
  const port = Number(process.env.PORT || 4173);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error("Invalid PORT");
  server.listen(port, "127.0.0.1", () =>
    console.log(
      "Music player: http://127.0.0.1:" +
        server.address().port +
        "\nCatalog: " +
        catalog,
    ),
  );
}
