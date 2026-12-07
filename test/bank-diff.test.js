import test from "node:test";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import { fileDifference, bankSignatures, diffSignatures } from "../extractor/bank-diff.js";
import { isMusicSuite, isMusicSuiteBank } from "../extractor/music-suite.js";

test("files compare by CRC and size, or are uncompared without another archive", () => {
  const files = new Map([["a", { crc: 1, size: 2 }], ["b", { crc: 1, size: 2 }], ["c", { crc: 1, size: 2 }], ["d", { crc: 1, size: 2 }]]);
  const other = new Map([["a", { crc: 1, size: 2 }], ["b", { crc: 9, size: 2 }], ["c", { crc: 1, size: 3 }]]);
  assert.deepEqual(["a", "b", "c", "d"].map((f) => fileDifference(files, other, f)), ["unchanged", "changed", "changed", "added"]);
  assert.equal(fileDifference(files, undefined, "a"), "uncompared");
  assert.equal(fileDifference(files, null, "missing"), "uncompared");
});

test("bank signatures key each scanned object by ID with its type and CRC", () => {
  const one = Buffer.from([1, 0, 0, 0, 7]), two = Buffer.from([2, 1, 0, 0]);
  const scanned = [];
  const scan = (bytes, { onObject }) => {
    scanned.push(bytes);
    onObject(4, one);
    onObject(11, two);
  };
  const bank = Buffer.from("bank");
  assert.deepEqual(bankSignatures(bank, scan), new Map([["1", "4/" + crc32(one)], ["258", "11/" + crc32(two)]]));
  assert.deepEqual(scanned, [bank]);
});

test("signature diffs list added, removed and changed IDs in sorted order", () => {
  const a = new Map([["3", "4/1"], ["10", "4/2"], ["2", "2/5"], ["7", "2/7"]]);
  const b = new Map([["2", "2/5"], ["7", "2/8"], ["9", "4/1"], ["1", "4/0"]]);
  assert.deepEqual(diffSignatures(a, b), { added: ["10", "3"], removed: ["1", "9"], changed: ["7"] });
  assert.deepEqual(diffSignatures(new Map(), new Map()), { added: [], removed: [], changed: [] });
});

test("music suite names match the soundbank prefixes case-insensitively", () => {
  for (const name of ["MUS_Combat", "mus_x", "ENVP_Music_A", "enva_musicB", "MXGS_1"]) assert.equal(isMusicSuite(name), true, name);
  for (const name of ["SFX_MUS_x", "ENVP_Amb", "MXG_x", ""]) assert.equal(isMusicSuite(name), false, name);
});

test("music suite banks match exactly what the old export path pattern matched", () => {
  const old = (file) => /\/(?:MUS_|MXGS_|ENVP_Music|ENVA_Music).*\.bnk$/i.test(file);
  const samples = [
    "Data/Sounds/wwise/MUS_Combat.bnk", "Data/Sounds/wwise/mus_combat.BNK", "MUS_Root.bnk",
    "Data/MUS_folder/ambient.bnk", "Data/x/SFX_MUS.bnk", "Data/x/MUS_Combat.wem", "Data/x/MUS_a.bnk.xml",
    "Data/ENVA_Music/b.bnk", "Data/x/ENVP_Musical.bnk", "Data/x/MXGS_.bnk", "/MUS_.bnk", "a//MUS_x.bnk",
  ];
  for (const file of samples) assert.equal(isMusicSuiteBank(file), old(file), file);
});
