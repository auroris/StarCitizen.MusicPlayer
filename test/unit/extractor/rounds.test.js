import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { Archive, musicPath } from "../../../extractor/archive.ts";
import { buildCatalogAsync } from "../../../extractor/catalog.ts";
import { runRoundsAsync } from "../../../extractor/rounds.ts";
import { indexableArchive } from "../../../extractor/archive-entry.ts";
import { archiveSession } from "../../../browser/archive-session.ts";
import { bank } from "../../helpers/bank-builder.js";
import { recording } from "../../helpers/fake-wem.js";
import { p4k } from "../../helpers/p4k-builder.js";
import { PATHS, themeBank, triggers } from "../../helpers/music-archive.js";
import { ENTRY_KEY } from "../../../extractor/archive-entry.ts";

// A made-up archive with something in every round: XML files (one
// encrypted), music banks, other banks sought through (a recording only a
// bank holds), recordings of their own and a standalone track.
const recordings = [123, 124, 125, 126].map((id) => [id, recording({ packets: 400 + id })]);
const files = [
  { name: PATHS.xml, data: triggers, zstd: true, encrypted: true },
  { name: "Data/Libs/GameAudio/Other.xml", data: Buffer.from("<a>music</a>") },
  { name: "Data/Libs/GameAudio/Names.xml", data: Buffer.from("<a><WwiseState wwise_name='Calm'/></a>"), zstd: true },
  { name: PATHS.bank, data: themeBank([{ media: 123 }, { media: 124 }, { media: 125 }, { media: 126 }, { media: 900 }]), zstd: true },
  ...recordings.map(([id, data]) => ({ name: PATHS.wem(id), data, room: 3000 })),
  { name: "Data/Sounds/wwise/Dialogue.bnk", data: bank({ media: [[900, recording({ packets: 50 })]] }) },
  { name: "Data/Sounds/wwise/Weapons.bnk", data: bank({ media: [[901, Buffer.alloc(64)]] }) },
  { name: "mods/JukeboxMusic/Anthem.ogg", data: Buffer.from("OggS" + "x".repeat(400)), room: 100 },
];

function install(t, bytes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-rounds-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "Data.p4k"), bytes);
  return dir;
}
// The index read as it goes: no reads made ahead.
const asItGoes = (archive) => {
  archive.prefetch = undefined;
  return buildCatalogAsync(archive);
};
// What an index of the archive in `dir` comes to: its catalog, or how it failed.
async function outcome(dir, build) {
  let archive;
  try {
    archive = new Archive(dir, musicPath);
    return { catalog: (await build(archive)).catalog };
  } catch (error) {
    return { error: error.message };
  } finally {
    archive?.close();
  }
}

test("each round is read ahead before its steps run, and let go when the next starts or the steps fail", async () => {
  const heard = [];
  const archive = {
    prefetch: async (round) => (heard.push(["prefetch", round]), () => heard.push(["let go"])),
  };
  function* steps(fail) {
    yield { whole: ["a"] };
    yield { heads: ["b"] };
    if (fail) throw Error("broken");
    return "done";
  }
  assert.equal(await runRoundsAsync(steps(), archive), "done");
  assert.deepEqual(heard, [["prefetch", { whole: ["a"] }], ["let go"], ["prefetch", { heads: ["b"] }], ["let go"]]);
  heard.length = 0;
  await assert.rejects(runRoundsAsync(steps(true), archive), /broken/);
  assert.deepEqual(heard.filter(([what]) => what === "let go").length, 2, "let go when the steps fail too");
  // An archive that reads nothing ahead runs the same steps.
  assert.equal(await runRoundsAsync(steps(), {}), "done");
});

test("an index whose reads are made ahead is the index read as it goes", async (t) => {
  const dir = install(t, p4k(files));
  const sync = await outcome(dir, asItGoes);
  assert.ok(sync.catalog, sync.error);
  assert.ok(Object.keys(sync.catalog.media).length >= 5, "recordings of their own and from a bank");
  // Every round was made ahead: the reads asked for while the steps ran were
  // answered from what was read already.
  let readsAsked = 0;
  const asyncResult = await outcome(dir, (archive) => {
    const readAt = archive.readAt;
    archive.readAt = (offset, length) => (readsAsked++, readAt(offset, length));
    return buildCatalogAsync(archive);
  });
  assert.deepEqual(asyncResult, sync);
  assert.equal(readsAsked, 0, "nothing was read as it went");
});

test("more recordings than a round holds are read ahead in several rounds, to the same index", async (t) => {
  // Over two batches of recordings (BATCH in extractor/recordings.js).
  const many = Array.from({ length: 1100 }, (_, i) => [2000 + i, recording({ packets: 20 + (i % 7) })]);
  const dir = install(t, p4k([
    { name: PATHS.xml, data: triggers },
    { name: PATHS.bank, data: themeBank(many.map(([id]) => ({ media: id }))), zstd: true },
    ...many.map(([id, data]) => ({ name: PATHS.wem(id), data })),
  ]));
  const sync = await outcome(dir, asItGoes);
  assert.ok(sync.catalog, sync.error);
  assert.equal(Object.keys(sync.catalog.media).length, many.length);
  let readsAsked = 0,
    heads = 0;
  const asyncResult = await outcome(dir, (archive) => {
    const { readAt, prefetch } = archive;
    archive.readAt = (offset, length) => (readsAsked++, readAt(offset, length));
    archive.prefetch = (round) => (round.heads?.length && heads++, prefetch.call(archive, round));
    return buildCatalogAsync(archive);
  });
  assert.deepEqual(asyncResult, sync);
  assert.equal(heads, 3, "three rounds of heads");
  assert.equal(readsAsked, 0, "nothing was read as it went");
});

test("a broken archive fails the same way, at the same place, whether its reads are made ahead or not", async (t) => {
  const bytes = p4k(files);
  // Where the entries' data ends and the directory begins.
  const archive = new Archive(install(t, bytes), musicPath),
    directory = archive.directory.start,
    places = [...archive.files.values()].map((entry) => entry.header).sort((a, b) => a - b);
  archive.close();
  const cases = [];
  // Each entry's local header spoiled, its data spoiled, and stretches cut.
  for (const at of places) {
    for (const delta of [0, 4, 30, 60, 200, 3100, 3500]) {
      if (at + delta + 8 > directory) continue;
      const broken = Buffer.from(bytes);
      broken.fill(0xa5, at + delta, at + delta + 8);
      cases.push(broken);
    }
  }
  let failed = 0;
  for (const broken of cases) {
    const dir = install(t, broken);
    const sync = await outcome(dir, asItGoes),
      ahead = await outcome(dir, (a) => buildCatalogAsync(a));
    assert.deepEqual(ahead, sync);
    if (sync.error) failed++;
  }
  assert.ok(failed > 5, `${failed} of ${cases.length} cases fail`);
  // Reads that fail when made ahead are made again when asked for: an
  // archive that cannot be read ahead indexes as it would have.
  const dir = install(t, bytes);
  const flaky = await outcome(dir, (a) => {
    const { descriptor, read, peek, prefetch } = indexableArchive({
      files: a.files, size: a.size, readAt: (offset, n) => a.readAt(offset, n), unpack: a.unpack,
      readAsync: async () => {
        throw Error("The archive could not be read ahead");
      },
    });
    Object.assign(a, { descriptor, read, peek, prefetch });
    return buildCatalogAsync(a);
  });
  assert.deepEqual(flaky, await outcome(dir, asItGoes));
});

test("the web worker's index with reads made ahead is the desktop app's", async (t) => {
  const bytes = p4k(files);
  const dir = install(t, bytes);
  const asked = [];
  // Decryption as the app does it.
  const desktop = await outcome(dir, asItGoes);
  assert.ok(desktop.catalog);
  const { aesCbcDecryptor } = await import("../../../browser/aes.ts");
  const aes = aesCbcDecryptor(Buffer.from(ENTRY_KEY, "hex"));
  const session = archiveSession({
    read: (file, offset, length) => file.bytes.subarray(offset, offset + length),
    readAsync: async (file, offset, length) => (asked.push(length), file.bytes.subarray(offset, offset + length)),
    digest: async (data) => createHash("sha256").update(data).digest(),
    decrypt: (data) => Buffer.from(aes(data).buffer),
    inflater: async () => (await import("node:zlib")).zstdDecompressSync,
    decoder: async () => ({}),
  });
  await session.handle({ method: "open", value: { size: bytes.length, bytes } });
  const catalog = await session.handle({ method: "index" });
  assert.deepEqual(catalog, desktop.catalog);
  assert.ok(asked.length >= 3, "the rounds were read ahead");
});
