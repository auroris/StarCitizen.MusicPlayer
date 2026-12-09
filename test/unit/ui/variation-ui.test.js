import test from "node:test";
import assert from "node:assert/strict";
import {
  describeVariations,
  filterVariations,
  adjacentVariation,
  createNavHistory,
} from "../../../src/catalog/variation-state.ts";
import { matchingCues, filterSharedCues } from "../../../src/catalog/other-cues.ts";
import { Player } from "../../../src/audio/engine.ts";

test("describeVariations and filterVariations handle large variation sets cleanly", () => {
  const choices = Array.from({ length: 840 }, (_, i) => i + 1);
  const segs = new Map(
    choices.map((id, i) => [
      id,
      {
        id,
        bank: i % 2 === 0 ? "MUS_Global" : "MUS_Pyro_Space",
        durationMs: (15 + (i % 180)) * 1000,
        markers:
          i === 41
            ? { AkMusicMarkerWwise: [{ id: 1, fPosition: 0, pMarkerName: "Boss Intro" }] }
            : {},
        tracks:
          i % 3 === 0
            ? [
                { id: 101, clips: [{ sourceID: 301, trackID: 0 }, { sourceID: 302, trackID: 1 }] },
                { id: 102, clips: [{ sourceID: 301, trackID: 0 }] },
              ]
            : [{ id: 101, clips: [{ sourceID: 301, trackID: 0 }] }],
      },
    ]),
  );
  const nodes = {
    42: { parent: [10000], AkMeterInfo: { fTempo: 90, bMeterInfoFlag: 0 } },
    10000: { AkMeterInfo: { fTempo: 128, bMeterInfoFlag: 1 } },
  };
  const media = { 301: { audio: "a.wav" }, 302: { audio: "b.wav" } };
  const items = describeVariations(choices, {
    resolve: (id) => segs.get(id),
    nodes,
    media,
  });

  assert.equal(items.length, 840);
  assert.equal(items[41].bpm, 128);
  assert.deepEqual(items[41].markers, ["Boss Intro"]);

  assert.deepEqual(
    filterVariations(items, { query: "#42" }).map((x) => x.id),
    [42],
  );
  assert.deepEqual(
    filterVariations(items, { query: "boss intro" }).map((x) => x.id),
    [42],
  );
  assert.ok(
    filterVariations(items, { bank: "MUS_Pyro_Space", layers: "takes" }).every(
      (x) => x.bank === "MUS_Pyro_Space" && x.altTakeLayers > 0,
    ),
  );
  const longest = filterVariations(items, { sort: "duration-desc" });
  assert.ok(longest[0].durationMs >= longest[1].durationMs);
});

test("adjacentVariation wraps around", () => {
  const choices = ["a", "b", "c"];
  assert.equal(adjacentVariation(choices, "a", -1), "c");
  assert.equal(adjacentVariation(choices, "c", 1), "a");
});

test("Library playback finishes at the end of the selected variation", () => {
  const player = new Player({}, {});
  const voice = { sources: [], end: 10, master: { disconnect() {} } };
  player.ctx = { currentTime: 9 };
  player.current = voice;
  player.voices.add(voice);
  player.tick();
  assert.equal(player.current, voice);
  player.ctx.currentTime = 10;
  player.tick();
  assert.equal(player.current, null);
  assert.equal(player.voices.size, 0);
});

test("matchingCues attributes segments to narrowest cue, marks exact matches, and filters by query", () => {
  const segs = new Map([
    [
      1,
      {
        id: 1,
        durationMs: 32000,
        tracks: [
          { id: 101, clips: [{ sourceID: 197 }] },
          { id: 102, clips: [{ sourceID: 198 }] },
        ],
      },
    ],
    [
      2,
      {
        id: 2,
        durationMs: 32000,
        tracks: [
          { id: 103, clips: [{ sourceID: 197 }] },
          { id: 104, clips: [{ sourceID: 198 }] },
        ],
      },
    ],
    [
      3,
      {
        id: 3,
        durationMs: 60000,
        tracks: [
          { id: 105, clips: [{ sourceID: 197 }] },
          { id: 106, clips: [{ sourceID: 199 }] },
        ],
      },
    ],
  ]);
  const nodes = {
    2: { parent: [10000], AkMeterInfo: { fTempo: 90, bMeterInfoFlag: 0 } },
    10000: { AkMeterInfo: { fTempo: 120, bMeterInfoFlag: 1 } },
  };
  const cues = [
    { id: "global", name: "Global Music", locations: new Set(), choices: [1, 2, 3] },
    { id: "nyx-exact", name: "Nyx · Exact Cue", locations: new Set(["Nyx"]), choices: [2] },
    { id: "pyro-part", name: "Pyro · Partial Cue", locations: new Set(["Pyro"]), choices: [3] },
  ];
  const groups = matchingCues(segs.get(1), cues, (id) => segs.get(id), [1], nodes);

  assert.deepEqual(
    groups.map((g) => g.cue.id),
    ["nyx-exact", "pyro-part"],
  );
  assert.equal(groups[0].exact, true);
  assert.equal(groups[0].versions[0].bpm, 120);
  assert.equal(groups[0].versions[0].layers, 2);
  assert.equal(groups[1].exact, false);
  assert.equal(groups[1].shared, 1);
  assert.equal(groups[1].currentTotal, 2);

  assert.deepEqual(
    filterSharedCues(groups, "pyro partial").map((g) => g.cue.id),
    ["pyro-part"],
  );
  assert.deepEqual(filterSharedCues(groups, "stanton"), []);
});

test("createNavHistory tracks cue jumps, updates active variation, and navigates back/forward", () => {
  const hist = createNavHistory(3);
  assert.equal(hist.canBack(), false);
  assert.equal(hist.canForward(), false);

  hist.visit({ cueId: "a", segmentId: "a1", cueName: "Cue A", number: 1, total: 3 });
  hist.updateCurrent({ segmentId: "a3", number: 3, total: 3 });
  hist.visit({ cueId: "b", segmentId: "b2", cueName: "Cue B", number: 2, total: 5 });

  assert.equal(hist.canBack(), true);
  assert.equal(hist.previous().segmentId, "a3");

  const back = hist.back();
  assert.equal(back.cueId, "a");
  assert.equal(back.segmentId, "a3");
  assert.equal(hist.canForward(), true);

  const fwd = hist.forward();
  assert.equal(fwd.cueId, "b");
  assert.equal(fwd.segmentId, "b2");

  hist.back();
  hist.visit({ cueId: "c", segmentId: "c1", cueName: "Cue C", number: 1, total: 1 });
  assert.equal(hist.canForward(), false);
  assert.equal(hist.previous().cueId, "a");
});
