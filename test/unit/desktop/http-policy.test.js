import test from "node:test";
import assert from "node:assert/strict";
import {
  APP_CSP,
  WORKER_CSP,
  APP_TYPES,
  SERVER_TYPES,
  ENCODER_DIR,
  ENCODER_FILES,
  NOSNIFF,
  cspFor,
  rangeResponse,
} from "../../../desktop/http-policy.ts";

test("cspFor gives the workers that run WebAssembly wasm-eval and everything else the app policy", () => {
  assert.equal(cspFor("encode-worker.js"), WORKER_CSP);
  assert.equal(cspFor("wem-worker.js"), WORKER_CSP);
  assert.equal(cspFor("Encode-Worker.JS"), WORKER_CSP);
  assert.match(WORKER_CSP, /'wasm-unsafe-eval'/);
  for (const name of ["index.html", "ui.js", "ui/encode-worker.js", "ffmpeg-core.js", "style.css"])
    assert.equal(cspFor(name), APP_CSP, name);
  assert.match(APP_CSP, /frame-ancestors 'none'/);
  assert.doesNotMatch(APP_CSP, /wasm-unsafe-eval/);
});

test("MIME tables and encoder constants", () => {
  assert.equal(APP_TYPES[".js"], "text/javascript");
  assert.equal(APP_TYPES[".wasm"], "application/wasm");
  assert.equal(APP_TYPES[".ogg"], undefined);
  assert.equal(SERVER_TYPES[".html"], "text/html");
  assert.equal(SERVER_TYPES[".flac"], "audio/flac");
  assert.equal(SERVER_TYPES[".ogg"], "audio/ogg");
  assert.equal(SERVER_TYPES[".wem"], "application/octet-stream");
  assert.equal(ENCODER_DIR, "node_modules/@ffmpeg/core/dist/umd");
  assert.deepEqual([...ENCODER_FILES], ["ffmpeg-core.js", "ffmpeg-core.wasm"]);
  assert.deepEqual({ ...NOSNIFF }, { "X-Content-Type-Options": "nosniff" });
});

test("rangeResponse without a Range header serves the whole body", () => {
  assert.deepEqual(rangeResponse("GET", undefined, 10), {
    status: 200,
    start: 0,
    end: 9,
    headers: { "Content-Length": "10" },
  });
  assert.deepEqual(rangeResponse("GET", "items=0-1", 10).status, 200);
  assert.deepEqual(rangeResponse("GET", "bytes=0-1,4-5", 10).status, 200);
});

test("rangeResponse handles explicit, suffix and open-ended ranges", () => {
  assert.deepEqual(rangeResponse("GET", "bytes=0-0", 10), {
    status: 206,
    start: 0,
    end: 0,
    headers: { "Content-Range": "bytes 0-0/10", "Content-Length": "1" },
  });
  assert.deepEqual(rangeResponse("GET", "bytes=-3", 10), {
    status: 206,
    start: 7,
    end: 9,
    headers: { "Content-Range": "bytes 7-9/10", "Content-Length": "3" },
  });
  assert.deepEqual(rangeResponse("GET", "bytes=4-", 10), {
    status: 206,
    start: 4,
    end: 9,
    headers: { "Content-Range": "bytes 4-9/10", "Content-Length": "6" },
  });
  assert.deepEqual(rangeResponse("GET", "bytes=8-100", 10).headers["Content-Range"], "bytes 8-9/10");
});

test("rangeResponse reports unsatisfiable ranges as 416 without a length", () => {
  assert.deepEqual(rangeResponse("GET", "bytes=10-", 10), {
    status: 416,
    headers: { "Content-Range": "bytes */10" },
  });
});

test("rangeResponse ignores Range for HEAD and handles empty bodies", () => {
  assert.deepEqual(rangeResponse("HEAD", "bytes=0-0", 10), {
    status: 200,
    start: 0,
    end: 9,
    headers: { "Content-Length": "10" },
  });
  assert.deepEqual(rangeResponse("GET", undefined, 0), {
    status: 200,
    start: 0,
    end: -1,
    headers: { "Content-Length": "0" },
  });
  assert.equal(rangeResponse("GET", "bytes=0-0", 0).status, 416);
  assert.equal(rangeResponse("HEAD", "bytes=0-0", 0).status, 200);
});
