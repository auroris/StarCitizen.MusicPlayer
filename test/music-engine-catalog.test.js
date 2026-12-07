// Catalog queries the Music Logic options use.
import test from "node:test";
import assert from "node:assert/strict";
import { Catalog } from "../public/music-engine-catalog.js";
import { world } from "./helpers/music-fixtures.js";

const randomOf = (w) => w.nodes.PR.pPlayList[0].AkMusicRanSeqPlaylistItem.pPlayList.AkMusicRanSeqPlaylistItem;

test("fileChoices lists each opening of a random playlist with its draws", () => {
  const files = new Catalog(world()).fileChoices("a1", "PR");
  assert.deepEqual(files.map((f) => [f.segment, f.draws.length]), [["r1", 1], ["r2", 1], ["r3", 1]]);
});

test("fileChoices offers nothing when a random playlist can open only one way", () => {
  const w = world();
  const random = randomOf(w);
  random.pPlayList.AkMusicRanSeqPlaylistItem = random.pPlayList.AkMusicRanSeqPlaylistItem.slice(0, 1);
  assert.deepEqual(new Catalog(w).fileChoices("a1", "PR"), []);
  assert.deepEqual(new Catalog(world()).fileChoices("a1", "PA"), [], "a sequence draws nothing");
});
