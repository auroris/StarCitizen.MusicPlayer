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

test("a jump to a playlist item goes on from that item, through nested and random groups", () => {
  const seg = (id, pid) => ({ SegmentID: id, Loop: "1", playlistItemID: pid });
  const group = (label, pid, kids, Loop = "1") => ({
    SegmentID: "0", playlistItemID: pid, eRSType: { label }, Loop, pPlayList: { AkMusicRanSeqPlaylistItem: kids },
  });
  const catalog = (root) =>
    new Catalog({ nodes: { P: { type: "CAkMusicRanSeqCntr", pPlayList: [{ AkMusicRanSeqPlaylistItem: root }] } }, segments: new Map(["a", "b", "c", "x", "y"].map((id) => [id, {}])) });
  const take = (it, n) => Array.from({ length: n }, () => it.next());
  const flat = catalog(group("ContinuousSequence", "1", [seg("a", "10"), seg("b", "11"), seg("c", "12")], "0"));
  assert.deepEqual(take(flat.playlist({ target: "P", jump: "11", key: "k" }, () => () => 0), 5), ["b", "c", "a", "b", "c"]);
  // Into a random group: it draws its child (by the jump's draws), then the playlist goes on after it.
  const nested = catalog(group("ContinuousSequence", "1", [seg("a", "10"), group("StepRandom", "20", [seg("x", "21"), seg("y", "22")]), seg("c", "12")]));
  const it = nested.playlist({ target: "P", jump: "20", key: "k", draws: [0.25], jumpDraws: [0.75] }, () => () => 0);
  assert.deepEqual(take(it, 3), ["y", "c", null]);
  assert.deepEqual([...nested.openings("P", "20")], [["x", [0.25]], ["y", [0.75]]], "the forced path to the item draws nothing");
  // A Step group remembers the jump as played.
  const steps = catalog(group("StepSequence", "1", [seg("a", "10"), seg("b", "11"), seg("c", "12")]));
  const jumped = steps.playlist({ target: "P", jump: "11", key: "k" }, () => () => 0);
  assert.equal(jumped.next(), "b");
  assert.equal(steps.playlist({ target: "P", key: "k", states: jumped.states() }, () => () => 0).next(), "c");
});
