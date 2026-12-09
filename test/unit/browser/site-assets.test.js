import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { copySiteAssets } from "../../../browser/site-assets.ts";

test("the exported catalog's classic worker can load its reader and decode a request", async t => {
  const out = await fs.mkdtemp(path.join(os.tmpdir(), "sc-site-assets-"));
  t.after(() => fs.rm(out, { recursive: true, force: true }));
  await copySiteAssets(out);
  const source = await fs.readFile(path.join(out, "wem-worker.js"), "utf8");
  const self = {}, requests = [];
  let reply;
  vm.runInNewContext(source, {
    self,
    importScripts(url) { assert.equal(url, "/decoder/vgmstream-runtime.js"); },
    // Empty valid module; the runtime stub stands in for the decoder.
    async fetch(url) {
      requests.push(url);
      return new Response(Uint8Array.from(url.endsWith(".wasm") ? [0, 97, 115, 109, 1, 0, 0, 0] : [17]));
    },
    createVgmRuntime() {
      return {
        FS: { writeFile(_path, data) { assert.deepEqual([...data], [17]); }, readFile: () => Uint8Array.of(23) },
        callMain: () => 0,
      };
    },
    postMessage(value) { reply = value; },
  });
  await self.onmessage({ data: { id: 42, path: "audio/7.wem", size: 1 } });
  assert.equal(reply.error, undefined);
  assert.equal(reply.id, 42);
  assert.deepEqual([...new Uint8Array(reply.wav)], [23]);
  assert.deepEqual(requests, ["/decoder/vgmstream-cli.wasm", "/data/audio/7.wem"]);
});
