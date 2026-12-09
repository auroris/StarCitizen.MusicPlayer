// The readers src/workers/wem-worker.ts keeps across requests (httpRecordings):
// a server that ignores ranges sends each file once, not once a piece.
import test from "node:test";
import assert from "node:assert/strict";
import { httpRecordings } from "../../../src/audio/http-recording.ts";

const text = (bytes) => Buffer.from(bytes).toString();

// A server of files { url: body }; `ranges` false answers every range with the whole file.
function server(files, { ranges = true } = {}) {
  const asked = [];
  const fetch = async (url, options = {}) => {
    asked.push([url, options.method ?? "GET", options.headers?.Range]);
    const body = Buffer.from(files[url] ?? "");
    const range = /^bytes=(\d+)-(\d+)$/.exec(options.headers?.Range ?? ""),
      part = range && ranges,
      bytes = part ? body.subarray(Number(range[1]), Number(range[2]) + 1) : body;
    return {
      ok: url in files,
      status: !(url in files) ? 404 : part ? 206 : 200,
      headers: new Headers({ "Content-Length": String(bytes.length) }),
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    };
  };
  return { asked, fetch };
}

test("a server that ignores ranges sends each file once across requests, for the few files read last", async () => {
  const files = { "/a.wem": "0123456789", "/b.wem": "abcdefghij", "/c.wem": "ABCDEFGHIJ" };
  const { asked, fetch } = server(files, { ranges: false }),
    recordingOf = httpRecordings(2, fetch);
  // One request per piece, each with a reader of its own asking.
  assert.equal(text(await (await recordingOf("/a.wem", 10)).read(0, 4)), "0123");
  assert.equal(text(await (await recordingOf("/a.wem", 10)).read(6, 4)), "6789");
  assert.equal(text(await (await recordingOf("/b.wem", 10)).read(2, 2)), "cd");
  assert.equal(text(await (await recordingOf("/a.wem", 10)).read(4, 2)), "45");
  assert.deepEqual(asked.map(([url]) => url), ["/a.wem", "/b.wem"], "each file once");
  // Only two are kept: c pushes out b, read longest ago.
  await (await recordingOf("/c.wem", 10)).read(0, 1);
  await (await recordingOf("/b.wem", 10)).read(0, 1);
  await (await recordingOf("/a.wem", 10)).read(0, 1);
  assert.deepEqual(asked.map(([url]) => url), ["/a.wem", "/b.wem", "/c.wem", "/b.wem", "/a.wem"]);
});

test("a length not given is asked for once; a file that cannot be had is asked for again", async () => {
  const files = { "/a.wem": "0123456789" };
  const { asked, fetch } = server(files),
    recordingOf = httpRecordings(2, fetch);
  assert.equal((await recordingOf("/a.wem")).size, 10);
  assert.equal(text(await (await recordingOf("/a.wem")).read(2, 3)), "234");
  assert.deepEqual(asked, [["/a.wem", "HEAD", undefined], ["/a.wem", "GET", "bytes=2-4"]]);
  await assert.rejects(recordingOf("/gone.wem"), /Missing audio/);
  files["/gone.wem"] = "xy";
  assert.equal((await recordingOf("/gone.wem")).size, 2);
});
