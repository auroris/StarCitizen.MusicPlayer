import test from "node:test";
import assert from "node:assert/strict";
import { fnv1, wwiseId } from "../../../extractor/fnv.ts";
import { isSelectedSource, standaloneTrack, referencedBank } from "../../../extractor/discovery.ts";

test("FNV-1 matches the published 32-bit values", () => {
  assert.equal(fnv1(""), 2166136261);
  assert.equal(fnv1("a"), 0x050c5d7e);
  assert.equal(fnv1("foobar"), 0x31f0b262);
});

test("Wwise IDs hash the lower-cased UTF-8 name as an unsigned 32-bit number", () => {
  assert.equal(wwiseId("play_theme"), 2479442773);
  assert.equal(wwiseId("Play_Theme"), 2479442773);
  // Non-ASCII names hash their UTF-8 bytes.
  assert.equal(wwiseId("CAFÉ"), 1719915377);
});

test("export sources are music banks, XML and OGG files, or files named init", () => {
  const selected = [
    "Data/Sounds/wwise/MUS_Combat.bnk", "Data/Sounds/wwise/sc_mus_x.bnk", "Data/Libs/GameAudio/Music.xml",
    "mods/JukeboxMusic/track.ogg", "Data/x/soundtrack/a.OGG", "Data/Sounds/wwise/Init.bnk", "init.xml",
  ];
  const rejected = [
    "Data/Sounds/wwise/MUS_Combat.wem", "Data/Sounds/wwise/sfx_mus_x.bnk", "Data/Sounds/wwise/initial.bnk",
    "Data/Libs/GameAudio/ship.xml", "Data/music/readme.txt",
  ];
  for (const file of selected) assert.equal(isSelectedSource(file), true, file);
  for (const file of rejected) assert.equal(isSelectedSource(file), false, file);
});

test("only jukebox mod OGG files are standalone tracks", () => {
  assert.deepEqual(standaloneTrack("mods/JukeboxMusic/sub/Song One.ogg"), {
    id: "Song One", name: "Song One", audio: "sources/mods/JukeboxMusic/sub/Song One.ogg", source: "mods/JukeboxMusic/sub/Song One.ogg",
  });
  for (const file of ["mods/JukeboxMusic/a.OGG", "mods/jukeboxmusic/a.ogg", "Data/mods/JukeboxMusic/a.ogg", "mods/JukeboxMusic/a.wem"])
    assert.equal(standaloneTrack(file), null, file);
});

test("referenced banks match by file name or by path below the Wwise folder", () => {
  const names = new Set(["mus_a.bnk", "sub/mus_b.bnk"]);
  assert.equal(referencedBank("Data/Sounds/wwise/x/MUS_A.bnk", names), true);
  assert.equal(referencedBank("Data/Sounds/Wwise/Sub/MUS_B.bnk", names), true);
  assert.equal(referencedBank("Data/Other/sub/mus_b.bnk", names), false);
  assert.equal(referencedBank("Data/Sounds/wwise/mus_c.bnk", names), false);
});
