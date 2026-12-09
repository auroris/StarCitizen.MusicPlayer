import test from "node:test";
import assert from "node:assert/strict";
import { buildCatalog } from "../../helpers/steps.js";
import { bank, chunk } from "../../helpers/bank-builder.js";
import { recording } from "../../helpers/fake-wem.js";
import { PATHS, memoryArchive, themeBank, triggers } from "../../helpers/music-archive.js";

// The game's other banks, which only matter for recordings they hold.
const ALPHA = "Data/Sounds/wwise/Alpha.bnk",
  ZETA = "Data/Sounds/wwise/Zeta.bnk";
const wem = recording();
const SILENCE = 0x00650002; // a source plug-in: no recording at all

async function index(files) {
  const archive = memoryArchive({ [PATHS.xml]: triggers, ...files });
  const notes = {};
  const { catalog } = await buildCatalog(archive, { note: (name, value) => (notes[name] = value) });
  return { archive, catalog, notes, banksRead: archive.reads.filter((name) => name.endsWith(".bnk")) };
}

test("the game's other banks are left unread when every recording is a file of its own", async () => {
  const { catalog, notes, banksRead } = await index({
    [PATHS.bank]: themeBank([{ media: 123, stream: 2 }]),
    [PATHS.wem(123)]: wem,
    [ALPHA]: bank({ media: [[123, wem]] }),
    [ZETA]: bank(),
  });
  assert.deepEqual(banksRead, [PATHS.bank]);
  assert.deepEqual(notes.otherBanks, { banks: 2, read: 0, soughtFor: [] });
  assert.deepEqual(catalog.events[0].directMedia, [123]);
  // The file wins over a bank's copy, as it always has.
  assert.equal(catalog.entries["audio/123.wav"].start, undefined);
});

test("a recording kept in a bank and found in no file sends the index through the other banks", async () => {
  const held = bank({ media: [[9, Buffer.alloc(40)], [123, wem]] });
  const { catalog, notes, banksRead } = await index({
    [PATHS.bank]: themeBank([{ media: 123, stream: 0 }]),
    [ALPHA]: bank(),
    [ZETA]: held,
  });
  // Each bank once for what it holds, then the one that holds the recording
  // again, for the recording itself.
  assert.deepEqual(banksRead, [PATHS.bank, ALPHA, ZETA, ZETA]);
  assert.deepEqual(notes.otherBanks, { banks: 2, read: 2, soughtFor: [123] });
  const entry = catalog.entries[catalog.media[123].audio];
  assert.equal(entry.length, wem.length);
  assert.deepEqual(held.subarray(entry.start, entry.start + entry.length), wem);
});

test("a prefetched recording without its file is looked for in banks; a streamed one and a plug-in are not", async () => {
  const prefetched = await index({ [PATHS.bank]: themeBank([{ media: 123, stream: 1 }]), [ZETA]: bank({ media: [[123, wem]] }) });
  assert.deepEqual(prefetched.notes.otherBanks, { banks: 1, read: 1, soughtFor: [123] });
  assert.ok(prefetched.catalog.media[123]);

  // Neither can be in a bank, so their absence costs no reading; the cue stays.
  for (const sources of [[{ media: 123, stream: 2 }], [{ media: 123, plugin: SILENCE }]]) {
    const { catalog, notes, banksRead } = await index({
      [PATHS.bank]: themeBank(sources),
      [PATHS.wem(7)]: wem,
      [ZETA]: bank({ media: [[123, wem]] }),
    });
    assert.deepEqual(banksRead, [PATHS.bank]);
    assert.deepEqual(notes.otherBanks.soughtFor, []);
    assert.deepEqual(catalog.events[0].directMedia, [123]);
    assert.deepEqual(catalog.media, {});
  }
});

test("of the banks holding a recording the last in path order names it, music bank or not", async () => {
  // The music bank sorts between Alpha and Zeta, and is read first.
  const mine = themeBank([{ media: 123, stream: 0 }], [[123, wem]]);
  const fileOf = async (files) => {
    const { archive, catalog } = await index(files);
    const entry = catalog.entries["audio/123.wav"];
    return Object.keys(files).find((name) => name.endsWith(".bnk") && archive.read(name).length === entry.size);
  };
  // Sizes tell the banks apart: each holds the recording after different padding.
  const alpha = bank({ media: [[1, Buffer.alloc(8)], [123, wem]] }),
    zeta = bank({ media: [[1, Buffer.alloc(24)], [123, wem]] });
  assert.equal(await fileOf({ [PATHS.bank]: mine, [ALPHA]: alpha }), PATHS.bank);
  assert.equal(await fileOf({ [PATHS.bank]: mine, [ALPHA]: alpha, [ZETA]: zeta }), ZETA);
});

test("a bank that cannot be read fails the index only when the other banks are read", async () => {
  const broken = Buffer.concat([chunk("BKHD", Buffer.alloc(8)), Buffer.from("DATA")]);
  const streamed = await index({ [PATHS.bank]: themeBank([{ media: 123, stream: 2 }]), [PATHS.wem(123)]: wem, [ZETA]: broken });
  assert.ok(streamed.catalog.media[123]);
  await assert.rejects(
    async () => index({ [PATHS.bank]: themeBank([{ media: 123, stream: 0 }]), [ZETA]: broken }),
    /Zeta\.bnk: Invalid soundbank chunk/,
  );
});

test("progress counts the music banks, then the other banks while cues are linked, never stepping back", async () => {
  const steps = [];
  await buildCatalog(memoryArchive({
    [PATHS.xml]: triggers,
    [PATHS.bank]: themeBank([{ media: 123, stream: 0 }]),
    [ALPHA]: bank(),
    [ZETA]: bank({ media: [[123, wem]] }),
  }), { report: (progress) => steps.push([progress.step, progress.done, progress.total]) });
  assert.deepEqual(steps, [
    ["scan", undefined, undefined],
    ["dump", 0, 1], ["dump", 1, 1],
    ["catalog", undefined, undefined],
    ["catalog", 2, 2],
    ["desktop_media", 0, 1], ["desktop_media", 1, 1],
  ]);
  // With every recording in a file of its own, the step carries no count.
  const quiet = [];
  await buildCatalog(memoryArchive({
    [PATHS.xml]: triggers, [PATHS.bank]: themeBank([{ media: 123, stream: 2 }]), [PATHS.wem(123)]: wem, [ALPHA]: bank(),
  }), { report: (progress) => quiet.push([progress.step, progress.done]) });
  assert.deepEqual(quiet.filter(([step]) => step === "catalog"), [["catalog", undefined]]);
});
