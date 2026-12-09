// Who claims audio from the shared store, and in what order it decodes
// (src/audio/engine-ranks.ts), and that each claimant claims under its own name.
import test from "node:test";
import assert from "node:assert/strict";
import { LIVE, RANK } from "../../../src/audio/engine-ranks.ts";
import { Player } from "../../../src/audio/engine.ts";
import { MusicHost } from "../../../src/music-logic/host/host.ts";
import { FakeOfflineContext, FakePlayer } from "../../helpers/music-host-fakes.js";
import { world } from "../../helpers/music-fixtures.js";
import { fromSeconds as S } from "../../../src/music-logic/engine/engine.ts";

test("ranks: the Library's track and what plays first, then standby, the guesses, the rest, exports", () => {
  const order = ["library", "playing", "standby", "hover", "next", "rest", "rendering"];
  for (let i = 1; i < order.length; i++) assert.ok(RANK[order[i - 1]] <= RANK[order[i]], order[i - 1] + " before " + order[i]);
  assert.equal(RANK.library, RANK.playing, "the Library's own track is level with what plays");
  assert.ok(Math.max(...LIVE.map((o) => RANK[o])) < RANK.rendering, "an export after everything live");
  assert.equal(RANK.mix, RANK.library, "a Library export as the Library's track");
  assert.deepEqual(LIVE, ["playing", "standby", "hover", "next", "rest"]);
  assert.ok(!LIVE.includes("rendering") && !LIVE.includes("library"));
});

test("a Player claims under the owner it is given, the Library's by default, at the Library's rank", () => {
  const claims = [];
  const store = { claim: (...a) => claims.push(a), release() {}, stream: () => ({}) };
  const segment = { id: "s", durationMs: 1000, tracks: [{ id: "t", clips: [{ trackID: "0", sourceID: "m", fPlayAt: 0, fBeginTrimOffset: 0, fEndTrimOffset: 0, fSrcDuration: 1000 }] }] };
  const media = { m: { audio: "m.ogg", sampleRate: 48000 } };
  assert.equal(new Player(media, {}, store).owner, "library");
  const live = new Player(media, {}, store, "live");
  live.cue(segment);
  assert.deepEqual(claims.map(([owner, , rank]) => [owner, rank]), [["live", RANK.library]]);
});

test("a render claims under an owner of its own, which forgetting what plays leaves be", async () => {
  const w = world(),
    player = new FakePlayer(),
    host = new MusicHost({ player, ...w, onError() {} });
  await host.activate();
  let owner, forgot;
  class Renderer extends FakePlayer {
    constructor(media, nodes, audio, own) {
      super();
      owner = own;
    }
    claim(o, items, rank) {
      assert.equal(o, owner);
      assert.equal(rank, RANK.rendering);
      host.forget(); // what plays is let go of mid-render
      forgot = player.claims.map(([o]) => o);
    }
  }
  const rec = { id: "v1", segment: "a1", takes: { ta1: "0" }, start: 0, origin: 0, offset: 0, stopAt: S(2), endAt: S(2), points: [[0, 1, true]] };
  await host.render({ voices: [rec], Renderer, Context: FakeOfflineContext });
  assert.match(owner, /^render\d+$/);
  assert.deepEqual(forgot, LIVE, "every live owner, and not the render's");
});
