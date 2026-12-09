import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { selectInstall, installKey } from "../../../desktop/install.ts";
import { atomicWrite, atomicWriteSync } from "../../../desktop/atomic-write.ts";

async function tempRoot(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc-select-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
const missing = (code = "ENOENT") => Object.assign(Error(code), { code });

test("adding an installation identifies it before recording it last without duplicates", async (t) => {
  const root = await tempRoot(t);
  const settings = path.join(root, "nested", "install.json");
  const a = path.join(root, "A"), b = path.join(root, "B");
  const calls = [];
  const identify = async (folder) => (calls.push(folder), { folder });
  assert.equal(await selectInstall(settings, true, async () => null, { identify }), null);
  assert.deepEqual(calls, []);
  assert.deepEqual(await selectInstall(settings, true, async () => a, { identify }), { folder: a });
  await selectInstall(settings, true, async () => b, { identify });
  await selectInstall(settings, true, async () => a, { identify });
  assert.deepEqual(JSON.parse(await fs.readFile(settings, "utf8")), [b, a]);
  assert.deepEqual(await fs.readdir(path.dirname(settings)), ["install.json"]);

  const failing = async () => { throw missing(); };
  await assert.rejects(selectInstall(settings, true, async () => b, { identify: failing }), /ENOENT/);
  assert.deepEqual(JSON.parse(await fs.readFile(settings, "utf8")), [b, a]);
});

test("reopening walks back from the most recent folder past missing installs", async (t) => {
  const root = await tempRoot(t);
  const settings = path.join(root, "install.json");
  const [a, b, c] = ["A", "B", "C"].map((name) => path.join(root, name));
  await fs.writeFile(settings, JSON.stringify([a, b, c]));
  const tried = [];
  const identify = (gone) => async (folder) => {
    tried.push(folder);
    if (gone[folder]) throw missing(gone[folder]);
    return { folder };
  };
  assert.deepEqual(await selectInstall(settings, false, undefined, { identify: identify({ [c]: "ENOENT", [b]: "ENOTDIR" }) }), { folder: a });
  assert.deepEqual(tried, [c, b, a]);
  assert.deepEqual(await selectInstall(settings, undefined, undefined, { identify: identify({}) }), { folder: c });
  assert.equal(await selectInstall(settings, false, undefined, { identify: identify({ [a]: "ENOENT", [b]: "ENOENT", [c]: "ENOENT" }) }), null);
  await assert.rejects(selectInstall(settings, false, undefined, { identify: identify({ [c]: "EACCES" }) }), /EACCES/);
});

test("explicit folders must have been added before", async (t) => {
  const root = await tempRoot(t);
  const settings = path.join(root, "install.json");
  const a = path.join(root, "A");
  const identify = async (folder) => ({ folder });
  await fs.writeFile(settings, JSON.stringify(a));
  assert.deepEqual(await selectInstall(settings, a + path.sep, undefined, { identify }), { folder: a + path.sep });
  for (const choice of [path.join(root, "B"), "A", root, 1, null])
    await assert.rejects(
      selectInstall(settings, choice, undefined, { identify }),
      { message: "Select this folder using Add installation before opening it." },
    );
});

test("install keys combine layout, resolved folder, build id, size, file count and directory length", () => {
  const folder = path.join(os.tmpdir(), "LIVE");
  assert.equal(
    installKey({ folder: folder + path.sep + ".", buildId: "123", size: 99, files: 3, directorySize: 40 }),
    JSON.stringify([11, folder, "123", 99, 3, 40]),
  );
  assert.equal(installKey({ folder, size: 1, files: 0, directorySize: 0 }), JSON.stringify([11, folder, null, 1, 0, 0]));
});

test("atomic writes replace the file and leave no temporary file behind on failure", async (t) => {
  const root = await tempRoot(t);
  const file = path.join(root, "deep", "state.json");
  await atomicWrite(file, "one");
  atomicWriteSync(file, "two");
  assert.equal(await fs.readFile(file, "utf8"), "two");
  // Renaming over a non-empty directory fails on every platform.
  const blocked = path.join(root, "blocked");
  await fs.mkdir(path.join(blocked, "child"), { recursive: true });
  await assert.rejects(atomicWrite(blocked, "x"));
  assert.throws(() => atomicWriteSync(blocked, "x"));
  assert.deepEqual((await fs.readdir(root)).sort(), ["blocked", "deep"]);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ["state.json"]);
});
