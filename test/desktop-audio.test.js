import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAudioService } from "../desktop/audio-service.cjs";
test("the desktop audio service serves archive ranges and clears old entries on install selection", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-range-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = path.join(dir, "Data.p4k");
  fs.writeFileSync(archive, "__OggSsample");
  const stat = fs.statSync(archive),
    install = { archive, size: stat.size, mtime: stat.mtimeMs, key: "first" };
  const service = createAudioService();
  t.after(() => service.close());
  service.select(install);
  service.mount({
    "track.ogg": { offset: 2, size: 10, packed: 10, method: 0 },
  });
  const request = new Request("https://player/data/track.ogg", {
    headers: { Range: "bytes=1-3" },
  });
  const partial = await service.audio(request, "track.ogg");
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get("Content-Range"), "bytes 1-3/10");
  assert.equal(await partial.text(), "ggS");
  service.select({ ...install, key: "second" });
  assert.equal((await service.audio(request, "track.ogg")).status, 404);
});
