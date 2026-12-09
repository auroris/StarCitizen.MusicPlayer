import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { selectInstall } from "../../../desktop/install.ts";

test("only native folder selections and the legacy picker setting authorize switching", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc-folders-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const settings = path.join(root, "install.json");
  const live = path.join(root, "LIVE");
  const ptu = path.join(root, "PTU");
  // Minimal ZIP64 directory, locator and end record for installation identification.
  const archive = Buffer.alloc(99);
  archive.writeUInt32LE(0x06064b50, 1);
  archive.writeBigUInt64LE(1n, 41);
  archive.writeUInt32LE(0x07064b50, 57);
  archive.writeBigUInt64LE(1n, 65);
  archive.writeUInt32LE(0x06054b50, 77);
  for (const folder of [live, ptu]) {
    await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, "Data.p4k"), archive);
  }
  assert.equal(await selectInstall(settings, false), null);
  await fs.writeFile(settings, JSON.stringify(live));
  assert.equal((await selectInstall(settings, false)).folder, live);
  await assert.rejects(selectInstall(settings, ptu), /Add installation/);
  assert.equal(await selectInstall(settings, true, async () => null), null);
  await assert.rejects(selectInstall(settings, true, async () => root), /ENOENT/);
  await assert.rejects(selectInstall(settings, root), /Add installation/);
  assert.equal((await selectInstall(settings, true, async () => ptu)).folder, ptu);
  assert.equal((await selectInstall(settings, false)).folder, ptu);
  assert.equal((await selectInstall(settings, live)).folder, live);
  assert.equal((await selectInstall(settings, ptu)).folder, ptu);

  for (const bad of ["{not json", JSON.stringify({ folder: live }), JSON.stringify(["relative"])]) {
    await fs.writeFile(settings, bad);
    assert.equal(await selectInstall(settings, false), null);
    await assert.rejects(selectInstall(settings, live), /Add installation/);
    assert.equal((await selectInstall(settings, true, async () => live)).folder, live);
    assert.deepEqual(JSON.parse(await fs.readFile(settings, "utf8")), [live]);
  }

  await fs.rm(settings);
  await fs.mkdir(settings);
  await assert.rejects(selectInstall(settings, false), /EISDIR|EPERM|EACCES/);
});
