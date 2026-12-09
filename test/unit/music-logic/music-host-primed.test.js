// The host tells the player where each voice stops, so that a voice near its
// stop waits only for audio that will be decoded (Player.primed).
import test from "node:test";
import assert from "node:assert/strict";
import { MusicHost } from "../../../src/music-logic/host/host.ts";
import { fromSeconds as S } from "../../../src/music-logic/engine/engine.ts";
import { world } from "../../helpers/music-fixtures.js";
import { FakePlayer } from "../../helpers/music-host-fakes.js";

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, msg + ": " + a + " vs " + b);

function voice(o = {}) {
  const v = {
    id: "v1", lane: "l1", root: "MUSIC", kind: "segment", role: "start", segment: "a1", takes: { ta1: 0 },
    silent: false, origin: 0, start: 0, entryAt: S(1), exitAt: S(9), stopAt: S(9.9), endAt: S(9.9),
    points: null, sync: null, planned: false, held: false, committed: true, ...o,
  };
  v.offset = v.start - v.origin;
  v.points ??= [[v.start, 1, true]];
  return v;
}

test("a voice's audio is waited for only up to where the voice stops", async () => {
  const player = new FakePlayer(),
    asked = [];
  const primed = player.primed.bind(player);
  player.primed = (prepared, at, until) => (asked.push({ at, until }), primed(prepared));
  const host = new MusicHost({ player, ...world() });
  await host.activate();
  host.setBase(0);
  const sync = (voices, seconds) => ((player.ctx.currentTime = seconds), host.sync(voices, S(seconds)));
  const whole = voice();
  sync([whole], 0);
  assert.equal(host.ready(whole), true);
  near(asked.at(-1).until, 9.9, "the voice's stop, in seconds of its piece");
  // Cut short by a change (a second and a half from where it is), and
  // started part-way into its piece.
  const cut = voice({ origin: S(-4), stopAt: S(3) });
  sync([cut], 1.5);
  assert.equal(host.ready(cut), true);
  near(asked.at(-1).at, 5.5, "where the voice is in its piece");
  near(asked.at(-1).until, 7, "its stop, counted into the piece like its position");
});