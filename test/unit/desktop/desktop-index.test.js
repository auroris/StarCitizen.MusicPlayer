import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { fingerprint, identify } from "../../../desktop/install.ts";
import { Archive, musicPath } from "../../../extractor/archive.ts";
import { buildCatalog } from "../../helpers/steps.js";
import { archiveSnapshot } from "../../../extractor/snapshot.ts";
import { archiveIdentity, identityKey, parseSnapshot, snapshot } from "../../../src/catalog/index-snapshot.ts";
import { bank } from "../../helpers/bank-builder.js";
import { recording } from "../../helpers/fake-wem.js";
import { p4k } from "../../helpers/p4k-builder.js";
import { PATHS, themeBank, triggers } from "../../helpers/music-archive.js";

// An install's folder as the desktop app is pointed at one: Data.p4k and the
// build's manifest beside it.
function install(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sc-desktop-index-")),
    folder = path.join(root, "LIVE");
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "Data.p4k"), p4k([
    { name: "Data/Objects/ship.cgf", data: Buffer.alloc(8) },
    { name: PATHS.xml, data: triggers, zstd: true, encrypted: true },
    { name: PATHS.bank, data: themeBank([{ media: 123, stream: 2 }, { media: 124, stream: 2 }]), zstd: true },
    { name: "Data/Sounds/wwise/Dialogue.bnk", data: bank({ media: [[9, Buffer.alloc(64)]] }) },
    // A recording the game has twice: the one in Media is the music's.
    { name: "Data/Sounds/wwise/English(US)/123.wem", data: recording({ packets: 40 }) },
    { name: PATHS.wem(123), data: recording({ packets: 2000 }), room: 3000 },
    { name: PATHS.wem(900001), data: Buffer.alloc(64, 3) },
    { name: PATHS.wem(124), data: recording(), room: 100 },
  ]));
  fs.writeFileSync(path.join(folder, "build_manifest.id"), JSON.stringify({ Data: { Version: "9.9.901.1", BuildId: "made-up-build" } }));
  return folder;
}

test("the desktop app's index of an install is the snapshot the CLI writes of it", async (t) => {
  const folder = install(t);

  // The CLI's (extractor/run.js --snapshot).
  const archive = new Archive(folder, musicPath);
  let cli;
  try {
    cli = await archiveSnapshot(archive, (await buildCatalog(archive)).catalog);
  } finally {
    archive.close();
  }
  assert.deepEqual(Object.keys(cli.catalog.media), ["123", "124"]);
  assert.equal(cli.catalog.entries["audio/123.wav"].size, recording({ packets: 2000 }).length, "the one in Media");
  assert.equal(cli.catalog.build, "9.9.901.1");

  // The desktop app's: the install told apart (install.cjs), indexed by its
  // worker (index-worker.js), and filed as the page files it
  // (src/ui/shell/desktop-catalog.ts).
  const found = await identify(folder);
  assert.deepEqual([found.channel, found.build], ["LIVE", "9.9.901.1"]);
  assert.equal(identityKey(archiveIdentity(found.key)), identityKey(cli.archive), "both know the archive by the same things");
  const { catalog, steps } = await new Promise((resolve, reject) => {
    const seen = [];
    const worker = new Worker(new URL("../../../desktop/index-worker.ts", import.meta.url), { workerData: folder });
    worker.on("message", ({ progress, catalog }) => (catalog ? resolve({ catalog, steps: seen }) : seen.push(progress.step)));
    worker.on("error", reject);
    worker.on("exit", (code) => code && reject(Error("The index worker left with " + code)));
  });
  assert.deepEqual([...new Set(steps)], ["scan", "dump", "catalog", "desktop_media"]);
  const desktop = snapshot(found, catalog);
  // The CLI's also holds the music's fingerprint, which the desktop app makes
  // in the background (install-service.cjs); the rest is the same.
  const { music, ...named } = cli.archive;
  assert.equal(await fingerprint(found.archive, catalog.entries), music);
  assert.equal(JSON.stringify(desktop), JSON.stringify({ ...cli, archive: named }), "byte for byte, as it would be written");
  // And it is an index either player takes back.
  assert.deepEqual(parseSnapshot(JSON.stringify(desktop)).archive, named);
});
