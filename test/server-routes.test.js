import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { resolveServerRequest } from "../server-routes.js";
import { createServer } from "../server.js";

const root = path.resolve("/app"),
  catalog = path.resolve("/catalog");
const route = (url, { host = "127.0.0.1:4173", method = "GET" } = {}) =>
  resolveServerRequest({ host, method, url }, { root, catalog });

test("server routes accept only local Host headers", () => {
  for (const host of ["127.0.0.1", "127.0.0.1:4173", "localhost", "LOCALHOST:80", "LocalHost"])
    assert.equal(route("/", { host }).kind, "public", host);
  assert.deepEqual(resolveServerRequest({ method: "GET", url: "/" }, { root, catalog }), { status: 403 });
  for (const host of ["", "example.com", "127.0.0.2", "localhost.evil", "localhost:", "localhost:abc", "evil.com:127.0.0.1", "[::1]"])
    assert.deepEqual(route("/", { host }), { status: 403 }, String(host));
});

test("server routes allow only GET and HEAD", () => {
  assert.equal(route("/", { method: "HEAD" }).kind, "public");
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS", "get"])
    assert.deepEqual(route("/", { method }), { status: 405 }, method);
  // Host is checked before method.
  assert.deepEqual(route("/", { host: "evil", method: "POST" }), { status: 403 });
});

test("server routes pick the public folder and default document", () => {
  assert.deepEqual(route("/"), { kind: "public", base: path.join(root, "public"), name: "index.html" });
  assert.deepEqual(route("/ui/x.js?v=1"), { kind: "public", base: path.join(root, "public"), name: "ui/x.js" });
  assert.equal(route("/a%20b.js").name, "a b.js");
  assert.throws(() => route("/%E0%A4%A"), URIError);
});

test("server routes map encoder files into the ffmpeg package", () => {
  for (const file of ["ffmpeg-core.js", "ffmpeg-core.wasm"])
    assert.deepEqual(route("/encoder/" + file), {
      kind: "encoder",
      base: path.join(root, "node_modules/@ffmpeg/core/dist/umd"),
      name: file,
    });
  assert.equal(route("/encoder/other.js").kind, "public");
});

test("server routes allowlist catalog data", () => {
  for (const name of [
    "catalog.json",
    "CATALOG.JSON",
    "audio/abc-123.wav",
    "audio/abc.FLAC",
    "sources/mods/JukeboxMusic/track_1.ogg",
    "sources/mods/jukeboxmusic/track.OGG",
  ])
    assert.deepEqual(route("/data/" + name), { kind: "data", base: catalog, name }, name);
  for (const name of [
    "",
    "catalog.txt",
    "audio/a.ogg",
    "audio/sub/a.wav",
    "audio/../catalog.json.wav",
    "..%2fsecret.json",
    "audio%2f..%2f..%2fsecret.json",
    "sources/mods/Other/a.ogg",
    "a.b.json",
    "audio/a b.wav",
  ])
    assert.deepEqual(route("/data/" + name), { status: 404 }, name);
  // Dot segments resolve in the URL parser, so these never reach the catalog.
  assert.deepEqual(route("/data/%2e%2e/secret.json"), { kind: "public", base: path.join(root, "public"), name: "secret.json" });
  assert.equal(route("/data/../../x.json").kind, "public");
});

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sc-server-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const appRoot = path.join(dir, "app"),
    data = path.join(dir, "catalog");
  await fs.mkdir(path.join(appRoot, "public"), { recursive: true });
  await fs.mkdir(path.join(data, "audio"), { recursive: true });
  await fs.writeFile(path.join(appRoot, "public", "index.html"), "<p>hi</p>");
  await fs.writeFile(path.join(appRoot, "public", "encode-worker.js"), "");
  await fs.writeFile(path.join(appRoot, "secret.json"), "{}");
  await fs.writeFile(path.join(data, "catalog.json"), "{\"a\":1}");
  await fs.writeFile(path.join(data, "audio", "a.wav"), "0123456789");
  const server = createServer({ catalog: data, root: appRoot });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const request = (p, { method = "GET", headers = {} } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port: server.address().port, path: p, method, headers },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
        },
      );
      req.on("error", reject);
      req.end();
    });
  return { appRoot, data, request };
}

test("server handler serves public files and catalog data with policy headers", async (t) => {
  const { request } = await fixture(t);
  const index = await request("/");
  assert.equal(index.status, 200);
  assert.equal(index.body, "<p>hi</p>");
  assert.equal(index.headers["content-type"], "text/html");
  assert.equal(index.headers["x-content-type-options"], "nosniff");
  assert.equal(index.headers["accept-ranges"], "bytes");
  assert.match(index.headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.match((await request("/encode-worker.js")).headers["content-security-policy"], /wasm-unsafe-eval/);
  const empty = await request("/encode-worker.js");
  assert.equal(empty.headers["content-length"], "0");

  const json = await request("/data/catalog.json");
  assert.equal(json.body, "{\"a\":1}");
  assert.equal(json.headers["content-security-policy"], "default-src 'none'");

  const partial = await request("/data/audio/a.wav", { headers: { Range: "bytes=2-4" } });
  assert.equal(partial.status, 206);
  assert.equal(partial.body, "234");
  assert.equal(partial.headers["content-range"], "bytes 2-4/10");
  assert.equal(partial.headers["content-type"], "audio/wav");
  const head = await request("/data/audio/a.wav", { method: "HEAD", headers: { Range: "bytes=2-4" } });
  assert.equal(head.status, 200);
  assert.equal(head.headers["content-length"], "10");
  const bad = await request("/data/audio/a.wav", { headers: { Range: "bytes=50-" } });
  assert.equal(bad.status, 416);
  assert.equal(bad.headers["content-range"], "bytes */10");
});

test("server handler rejects foreign hosts, methods, escapes and missing files", async (t) => {
  const { appRoot, request } = await fixture(t);
  assert.equal((await request("/", { headers: { Host: "example.com" } })).status, 403);
  assert.equal((await request("/", { method: "POST" })).status, 405);
  assert.equal((await request("/missing.html")).status, 404);
  assert.equal((await request("/../secret.json")).status, 404);
  assert.equal((await request("/%2e%2e/secret.json")).status, 404);
  assert.equal((await request("/..%2fsecret.json")).status, 404);
  assert.equal((await request("/%E0%A4%A")).status, 404);
  assert.equal((await request("/data/notes.txt")).status, 404);
  const link = path.join(appRoot, "public", "link.json");
  try {
    await fs.symlink(path.join(appRoot, "secret.json"), link, "file");
  } catch {
    return;
  }
  assert.equal((await request("/link.json")).status, 404);
});
