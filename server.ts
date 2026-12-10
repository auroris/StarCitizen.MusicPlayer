import { DATA_CSP, NOSNIFF, SERVER_TYPES, cspFor, rangeResponse } from "./desktop/http-policy.ts";
import { resolveServerRequest } from "./server-routes.ts";
import type { RendererSource } from "./browser/build-renderer.ts";
import http from "node:http";
import { createReadStream } from "node:fs";
import { stat, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { browserRuntime, decoderFile, installedDecoder } from "./extractor/decoder.ts";
import { isEntryPoint } from "./extractor/entry-point.ts";

const self = fileURLToPath(import.meta.url);
const defaultRoot = path.dirname(self);

// The audio decoder for the page's worker (src/workers/wem-worker.ts), from the one
// npm ci installed: the runtime script and the WebAssembly it runs, each
// checked against its release and kept once made.
function decoderFiles(folder = installedDecoder) {
  const made = new Map<string, Promise<Buffer>>();
  return (name: string) => {
    if (!made.has(name)) {
      made.set(
        name,
        Promise.resolve(folder()).then((dir) => {
          if (!dir) throw Error("The audio decoder is not installed (run npm ci).");
          return name.endsWith(".js") ? browserRuntime(dir).then((text) => Buffer.from(text)) : decoderFile(dir, name);
        }),
      );
      made.get(name)!.catch(() => made.delete(name));
    }
    return made.get(name)!;
  };
}

// The renderer (desktop/renderer-files.ts) built from the checkout's sources in
// memory, made again for each page load (browser/build-renderer.ts).
// `dispose()` stops the build, which otherwise keeps the process running.
function rendererFiles(root: string) {
  let source: Promise<RendererSource> | undefined;
  return {
    async file(name: string) {
      source ??= import("./browser/build-renderer.ts").then(({ rendererSource }) => rendererSource({ root })).catch(error => {
        source = undefined;
        throw error;
      });
      return (await source).file(name);
    },
    async dispose() {
      await (await source)?.dispose();
    },
  };
}
type RendererFiles = Pick<RendererSource, "file"> & { dispose?(): Promise<unknown> };

interface ServerOptions { catalog: string; root?: string; decoder?: typeof installedDecoder; renderer?: RendererFiles }
export function createHandler({ catalog, root = defaultRoot, decoder, renderer = rendererFiles(root) }: ServerOptions): http.RequestListener {
  const decoderAsset = decoderFiles(decoder);
  return async (req, res) => {
    try {
      const route = resolveServerRequest(
        { host: req.headers.host, method: req.method, url: req.url },
        { root, catalog },
      );
      if (route.status !== undefined) {
        res.writeHead(route.status).end();
        return;
      }
      if (route.kind === "decoder") {
        const bytes = await decoderAsset(route.name);
        res.writeHead(200, {
          "Content-Type": SERVER_TYPES[path.extname(route.name)],
          "Content-Length": String(bytes.length),
          ...NOSNIFF,
          "Content-Security-Policy": cspFor(route.name),
        });
        res.end(req.method === "HEAD" ? undefined : bytes);
        return;
      }
      let file = "", held: Buffer | null = null, size: number;
      if (route.kind === "renderer") {
        const bytes = await renderer.file(route.name);
        if (!bytes) return res.writeHead(404).end();
        held = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        size = held.length;
      } else {
        const base = await realpath(route.base);
        file = await realpath(path.resolve(base, route.name));
        const relative = path.relative(base, file);
        if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) return res.writeHead(404).end();
        const info = await stat(file);
        if (!info.isFile()) return res.writeHead(404).end();
        size = info.size;
      }
      const headers = {
        "Content-Type":
          SERVER_TYPES[path.extname(route.name).toLowerCase()] || "application/octet-stream",
        "Accept-Ranges": "bytes",
        ...NOSNIFF,
        "Content-Security-Policy": route.kind === "data" ? DATA_CSP : cspFor(route.name),
      };
      const range = rangeResponse(req.method, req.headers.range, size);
      Object.assign(headers, range.headers);
      if (range.status === 416) return res.writeHead(416, headers).end();
      res.writeHead(range.status, headers);
      if (req.method === "HEAD" || !size) res.end();
      else if (held) res.end(held.subarray(range.start, range.end + 1));
      else {
        const stream = createReadStream(file, { start: range.start, end: range.end });
        res.on("close", () => stream.destroy());
        stream.on("error", () => res.destroy()).pipe(res);
      }
    } catch (error) {
      const missing = error instanceof URIError || ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");
      if (!missing) console.error(error);
      if (!res.headersSent) res.writeHead(missing ? 404 : 500);
      res.end();
    }
  };
}

// The server, which stops building the renderer when it closes.
export function createServer({ root = defaultRoot, renderer = rendererFiles(root), ...options }: ServerOptions) {
  const server = http.createServer(createHandler({ ...options, root, renderer }));
  server.on("close", () => void renderer.dispose?.().catch(error => console.error(error)));
  return server;
}

if (isEntryPoint(import.meta.url)) {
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
        (server.address() as import("node:net").AddressInfo).port +
        "\nCatalog: " +
        catalog,
    ),
  );
}
