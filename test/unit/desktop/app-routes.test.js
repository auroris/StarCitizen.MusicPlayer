import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {
  APP_ORIGIN,
  resolveAppRequest,
  statusForError,
  isAppUrl,
  isAppFrame,
} from "../../../desktop/app-routes.ts";
import { APP_CSP, WORKER_CSP } from "../../../desktop/http-policy.ts";
import { RENDERER_FILES } from "../../../desktop/renderer-files.ts";

const root = path.resolve("/app");
const resolve = (p) => resolveAppRequest(APP_ORIGIN + p, root);
const status = (p) => {
  try {
    return resolve(p).status ?? 200;
  } catch (error) {
    return statusForError(error);
  }
};

test("app routes reject other hosts", () => {
  assert.deepEqual(resolveAppRequest("scmusic://other/index.html", root), { status: 404 });
  assert.deepEqual(resolveAppRequest("scmusic://player.evil/index.html", root), { status: 404 });
});

test("app routes send /data/ to the audio service with a decoded name", () => {
  assert.deepEqual(resolve("/data/audio/a%20b.wav"), { kind: "audio", name: "audio/a b.wav" });
  assert.deepEqual(resolve("/data/sources/x.ogg"), { kind: "audio", name: "sources/x.ogg" });
  assert.throws(() => resolve("/data/%E0%A4%A"), URIError);
  assert.equal(status("/data/%E0%A4%A"), 400);
});

test("a /data/ request may ask for some frames of the recording only", () => {
  assert.deepEqual(resolve("/data/audio/7.wav?from=240000&frames=240000"), { kind: "audio", name: "audio/7.wav", piece: { from: 240000, frames: 240000 } });
  assert.deepEqual(resolve("/data/audio/7.wav?from=0&frames=1"), { kind: "audio", name: "audio/7.wav", piece: { from: 0, frames: 1 } });
  for (const query of ["from=1", "frames=10", "from=-1&frames=10", "from=1.5&frames=10", "from=0&frames=0", "from=a&frames=b", "from=1&frames=99999999999"])
    assert.equal(status("/data/audio/7.wav?" + query), 400, query);
  assert.deepEqual(resolve("/data/audio/7.wav?other=1"), { kind: "audio", name: "audio/7.wav" });
});

test("app routes serve the renderer build's files, and only those", () => {
  assert.deepEqual(resolve("/"), {
    kind: "renderer",
    target: path.join(root, "renderer", "index.html"),
    file: "index.html",
    contentType: "text/html",
    csp: APP_CSP,
  });
  for (const file of RENDERER_FILES)
    assert.equal(resolve("/" + file).target, path.join(root, "renderer", file), file);
  for (const file of RENDERER_FILES) assert.ok(resolve("/" + file).contentType, file);
  assert.equal(resolve("/manifest.webmanifest").contentType, "application/manifest+json");
  assert.equal(resolve("/icons/player.svg").contentType, "image/svg+xml");
  assert.equal(resolve("/icons/player-192.png").contentType, "image/png");
  assert.match(APP_CSP, /media-src 'self' blob:/);
  assert.match(APP_CSP, /manifest-src 'self'/);
  assert.equal(resolve("/app.js").contentType, "text/javascript");
  assert.equal(resolve("/style.css").contentType, "text/css");
  assert.equal(resolve("/encode-worker.js").csp, WORKER_CSP);
  assert.equal(resolve("/wem-worker.js").csp, WORKER_CSP);
  // The sources are not served.
  for (const p of ["/app.ts", "/ui/seek-bar.js", "/library.js", "/music-engine-defaults.json", "/Encode-Worker.js"])
    assert.equal(status(p), 404, p);
});

test("app routes remap the encoder into the ffmpeg package", () => {
  const wasm = resolve("/encoder/ffmpeg-core.wasm");
  assert.equal(wasm.target, path.join(root, "node_modules/@ffmpeg/core/dist/umd", "ffmpeg-core.wasm"));
  assert.equal(wasm.contentType, "application/wasm");
  assert.equal(resolve("/encoder/ffmpeg-core.js").target, path.join(root, "node_modules/@ffmpeg/core/dist/umd", "ffmpeg-core.js"));
  assert.equal(status("/encoder/other.js"), 404);
  assert.equal(status("/encoder/ffmpeg-core.worker.js"), 404);
});

test("app routes reject traversal, nesting and unknown files", () => {
  for (const p of [
    "/../package.json",
    "/ui/../../desktop/main.cjs",
    "/%2e%2e/%2e%2e/package.json",
    "/%2e%2e%2fpackage.json",
    "/ui%2f..%2fx.js",
    "/..%5cx.js",
    "/ui/sub/x.js",
    "/ui/x.css",
    "/x.json",
    "/x.wasm",
    "/x.txt",
    "/x",
    "/.hidden.js",
    "/a.b.js",
  ])
    assert.equal(status(p), 404, p);
  // Dot segments resolve inside the URL parser, so this asks for /app.js.
  assert.equal(resolve("/ui/../app.js").target, path.join(root, "renderer", "app.js"));
});

test("statusForError maps errors to protocol statuses", () => {
  assert.equal(statusForError(new URIError("bad")), 400);
  assert.equal(statusForError(Object.assign(Error("x"), { code: "ENOENT" })), 404);
  assert.equal(statusForError(Object.assign(Error("x"), { code: "ENOTDIR" })), 404);
  assert.equal(statusForError(Object.assign(Error("x"), { code: "EACCES" })), 500);
  assert.equal(statusForError(Error("x")), 500);
  assert.equal(statusForError(undefined), 500);
  assert.equal(status("not a url"), 500);
});

test("isAppUrl requires the origin followed by a path", () => {
  assert.equal(isAppUrl("scmusic://player/"), true);
  assert.equal(isAppUrl("scmusic://player/index.html"), true);
  assert.equal(isAppUrl("scmusic://player"), false);
  assert.equal(isAppUrl("scmusic://player.evil/"), false);
  assert.equal(isAppUrl("scmusic://playerx/"), false);
  assert.equal(isAppUrl("https://example.com/"), false);
  assert.equal(isAppUrl(undefined), false);
  assert.equal(isAppUrl("http://a/x", "http://a"), true);
});

test("isAppFrame accepts only the live main frame on the app origin", () => {
  const mainFrame = { url: "scmusic://player/" };
  const window = { destroyed: false, isDestroyed() { return this.destroyed; }, webContents: { mainFrame } };
  assert.equal(isAppFrame(window, mainFrame), true);
  assert.equal(isAppFrame(null, mainFrame), false);
  assert.equal(isAppFrame(window, { url: "scmusic://player/" }), false);
  assert.equal(isAppFrame(window, null), false);
  mainFrame.url = "https://example.com/";
  assert.equal(isAppFrame(window, mainFrame), false);
  mainFrame.url = "scmusic://player/index.html";
  window.destroyed = true;
  assert.equal(isAppFrame(window, mainFrame), false);
});
