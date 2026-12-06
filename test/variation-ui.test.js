import test from "node:test";
import assert from "node:assert/strict";
import {
  describeVariations,
  filterVariations,
  adjacentVariation,
  randomVariation,
} from "../public/variation-state.js";
import { isMixDirty, resetDraft } from "../public/mix-state.js";
import { Player } from "../public/engine.js";

test("describeVariations and filterVariations handle large variation sets cleanly", () => {
  const choices = Array.from({ length: 840 }, (_, i) => "seg-" + (i + 1));
  const segs = new Map(
    choices.map((id, i) => [
      id,
      {
        id,
        bank: i % 2 === 0 ? "MUS_Global" : "MUS_Pyro_Space",
        durationMs: (15 + (i % 180)) * 1000,
        markers:
          i === 41
            ? { AkMusicMarkerWwise: [{ id: "1", fPosition: "0", pMarkerName: "Boss Intro" }] }
            : {},
        tracks:
          i % 3 === 0
            ? [
                { id: "t1", clips: [{ sourceID: "m1", trackID: "0" }, { sourceID: "m2", trackID: "1" }] },
                { id: "t2", clips: [{ sourceID: "m1", trackID: "0" }] },
              ]
            : [{ id: "t1", clips: [{ sourceID: "m1", trackID: "0" }] }],
      },
    ]),
  );
  const nodes = { "seg-42": { AkMeterInfo: { fTempo: "128.0" } } };
  const media = { m1: { audio: "a.wav" }, m2: { audio: "b.wav" } };
  const records = [{ id: "r1", cue: "global7", base: "seg-42", name: "Night Mix" }];
  const items = describeVariations(choices, {
    resolve: (id) => segs.get(id),
    nodes,
    media,
    cueId: "global7",
    records,
  });

  assert.equal(items.length, 840);
  assert.equal(items[41].bpm, 128);
  assert.equal(items[41].savedCount, 1);
  assert.deepEqual(items[41].markers, ["Boss Intro"]);

  assert.deepEqual(
    filterVariations(items, { query: "#42" }).map((x) => x.id),
    ["seg-42"],
  );
  assert.deepEqual(
    filterVariations(items, { query: "boss intro" }).map((x) => x.id),
    ["seg-42"],
  );
  assert.deepEqual(
    filterVariations(items, { onlySaved: true }).map((x) => x.id),
    ["seg-42"],
  );
  assert.ok(
    filterVariations(items, { bank: "MUS_Pyro_Space", layers: "takes" }).every(
      (x) => x.bank === "MUS_Pyro_Space" && x.altTakeLayers > 0,
    ),
  );
  const longest = filterVariations(items, { sort: "duration-desc" });
  assert.ok(longest[0].durationMs >= longest[1].durationMs);
});

test("adjacentVariation wraps around and randomVariation avoids repeating current", () => {
  const choices = ["a", "b", "c"];
  assert.equal(adjacentVariation(choices, "a", -1), "c");
  assert.equal(adjacentVariation(choices, "c", 1), "a");
  assert.notEqual(randomVariation(choices, "b", () => 0), "b");
  assert.notEqual(randomVariation(choices, "b", () => 0.99), "b");
});

test("isMixDirty detects changes against a saved preset and resetDraft clears custom edits", () => {
  const draft = {
    levels: { l1: -3 },
    takes: {},
    mutes: ["l2"],
    master: 0,
    custom: true,
    sourceTracks: ["l1"],
  };
  const saved = {
    mix: { levels: { l1: -3 }, takes: {}, mutes: ["l2"], master: 0 },
  };
  assert.equal(isMixDirty(draft, saved), false);
  draft.master = -2;
  assert.equal(isMixDirty(draft, saved), true);
  resetDraft(draft);
  assert.equal(draft.custom, false);
  assert.deepEqual(draft.levels, {});
  assert.deepEqual(draft.mutes, []);
  assert.equal(isMixDirty(draft, null), false);
});

test("Player.cancelPending restores current voice and tick promotes pending cleanly at track end", () => {
  const player = new Player({}, {});
  let disconnected = false;
  let cancelledAt = null;
  let restoredGain = null;
  const oldVoice = {
    id: "v1",
    sources: [],
    end: 10,
    originalEnd: 12,
    master: {
      disconnect() {},
      gain: {
        cancelScheduledValues(t) {
          cancelledAt = t;
        },
        setValueAtTime(v) {
          restoredGain = v;
        },
      },
    },
  };
  const pendingVoice = {
    id: "v2",
    sources: [],
    end: 25,
    originalEnd: 25,
    master: {
      disconnect() {
        disconnected = true;
      },
    },
  };
  player.ctx = { currentTime: 5 };
  player.voices.add(oldVoice);
  player.voices.add(pendingVoice);
  player.current = oldVoice;
  player.pending = { voice: pendingVoice, from: oldVoice, boundary: 10, sync: "ExitMarker" };

  assert.equal(player.cancelPending(), true);
  assert.equal(disconnected, true);
  assert.equal(player.pending, null);
  assert.equal(oldVoice.end, 12);
  assert.equal(cancelledAt, 5);
  assert.equal(restoredGain, 1);

  // Now simulate oldVoice reaching end right as pending boundary arrives
  const nextVoice = { id: "v3", sources: [], end: 30, master: { disconnect() {} } };
  player.voices.add(nextVoice);
  player.pending = { voice: nextVoice, from: oldVoice, boundary: 12.004, sync: "ExitMarker" };
  player.ctx.currentTime = 12.001;
  player.tick();
  assert.equal(player.current, nextVoice);
  assert.equal(player.pending, null);
  assert.equal(player.voices.has(oldVoice), false);
});
