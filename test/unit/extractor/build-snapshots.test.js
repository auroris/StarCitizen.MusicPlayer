import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildSnapshots } from "../../../extractor/build-snapshots.ts";
import { readSnapshot } from "../../../src/catalog/index-snapshot.ts";
import { writeArchive } from "../../browser/fixture/archive.js";

function snapshot(cwd, ...args) {
  const entry = fileURLToPath(new URL("../../../extractor/run.ts", import.meta.url));
  return spawnSync(process.execPath, [entry, "--snapshot", ...args], { cwd, encoding: "utf8" });
}

test("extract --snapshot publishes one folder, updating only its channel and version", async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "sc-snapshots-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const live = path.join(cwd, "Star Citizen", "live");
  const ptu = path.join(cwd, "Star Citizen", "PTU");
  writeArchive(live);
  writeArchive(ptu);
  const output = path.join(cwd, "snapshots");
  const liveFile = path.join(output, "LIVE-9.9.901.1.json.gz");
  const ptuFile = path.join(output, "PTU-9.9.901.1.json.gz");
  const first = snapshot(cwd, live);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(fs.readdirSync(output), [path.basename(liveFile)]);
  const second = snapshot(cwd, "--install", ptu);
  assert.equal(second.status, 0, second.stderr);
  const before = fs.readFileSync(ptuFile);

  fs.writeFileSync(path.join(live, "build_manifest.id"), JSON.stringify({ Data: { Version: "9.9.901.1", BuildId: "updated" } }));
  const again = snapshot(cwd, live);
  assert.equal(again.status, 0, again.stderr);
  const updated = await readSnapshot(new Blob([fs.readFileSync(liveFile)]));
  assert.equal(updated.channel, "LIVE");
  assert.equal(updated.archive.build, "updated");
  assert.deepEqual(fs.readFileSync(ptuFile), before);
  assert.equal(fs.readdirSync(output).length, 2);
});

test("automatic naming needs a valid manifest, while a custom output stays separate", t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "sc-snapshots-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const install = path.join(cwd, "LIVE");
  writeArchive(install);
  const manifest = path.join(install, "build_manifest.id");
  fs.unlinkSync(manifest);
  for (const content of [null, "{", '{"Data":{"Version":"../escape"}}']) {
    if (content) fs.writeFileSync(manifest, content);
    const result = snapshot(cwd, install);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /build_manifest\.id/);
    assert.match(result.stderr, /npm run extract -- --snapshot/);
    assert.doesNotMatch(result.stderr, /\n\s+at /);
  }
  fs.unlinkSync(manifest);
  const args = ["--install", install, "--output", "custom.json"];
  const custom = snapshot(cwd, ...args);
  assert.equal(custom.status, 0, custom.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(cwd, "custom.json"))).channel, "LIVE");
  assert.match(snapshot(cwd, ...args).stderr, /--output already exists/);
  assert.deepEqual(fs.readdirSync(path.join(cwd, "snapshots")), []);
});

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
