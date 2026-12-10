import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildSnapshots } from "../../../extractor/build-snapshots.ts";
import { readSnapshot } from "../../../src/catalog/index-snapshot.ts";
import { writeArchive } from "../../browser/fixture/archive.js";

test("publishing replaces the matching build by its contents and adds new versions", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sc-snapshots-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const install = path.join(root, "PTU");
  const archive = writeArchive(install);
  const output = path.join(root, "snapshots");
  fs.mkdirSync(output);
  const old = { format: "sc-music-index", version: 1, channel: "PTU", catalog: { build: "9.9.901.1" } };
  const legacyName = "PTU _ 9.9.901.1.json";
  const legacy = path.join(output, legacyName);
  fs.writeFileSync(legacy, JSON.stringify(old));
  fs.writeFileSync(path.join(output, "another PTU export.json"), JSON.stringify(old));
  const live = JSON.stringify({ ...old, channel: "LIVE" });
  fs.writeFileSync(path.join(output, "LIVE.json"), live);

  await buildSnapshots([install], output);
  const rebuilt = fs.readFileSync(legacy);
  assert.equal((await readSnapshot(new Blob([rebuilt]))).catalog.build, old.catalog.build);
  assert.equal(fs.readFileSync(path.join(output, "LIVE.json"), "utf8"), live);
  assert.deepEqual(fs.readdirSync(output).sort(), ["LIVE.json", legacyName]);

  const manifest = path.join(install, "build_manifest.id");
  fs.writeFileSync(manifest, JSON.stringify({ Data: { Version: "9.9.901.2", BuildId: "next" } }));
  await buildSnapshots([install], output);
  const added = path.join(output, "PTU-9.9.901.2.json.gz");
  const bytes = fs.readFileSync(added);
  assert.equal((await readSnapshot(new Blob([bytes]))).archive.build, "next");
  assert.deepEqual(fs.readFileSync(legacy), rebuilt);

  fs.unlinkSync(archive);
  await assert.rejects(buildSnapshots([install], output), /Data\.p4k/);
  assert.deepEqual(fs.readFileSync(added), bytes);
  assert.deepEqual(fs.readdirSync(output).sort(), ["LIVE.json", legacyName, path.basename(added)].sort());
});
