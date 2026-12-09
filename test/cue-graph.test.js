import { buildCatalog } from "./helpers/steps.js";
import test from "node:test";
import assert from "node:assert/strict";
import { assembleCues } from "../extractor/cue-graph.js";

test("bank completion order preserves suite overrides, switch branches, and layer order", async () => {
  const bindings = new Map([["event", [{ name: "Test cue" }]]]);
  const clip = { sourceID: "wem", trackID: "0", fPlayAt: "25" };
  const rules = { AkMusicTransitionRule: { srcID: "segment", dstID: "outro" } };
  const suite = {
    file: "MUS_Test.bnk",
    objects: [
      ["event", { actions: ["switch", "play"] }],
      [
        "switch",
        {
          type: "CAkActionSetSwitch",
          action: { ulSwitchGroupID: "state", ulSwitchStateID: "high" },
        },
      ],
      ["play", { type: "CAkActionPlay", action: { idExt: "container" } }],
      [
        "container",
        {
          children: ["segment"],
          pRules: rules,
          pArguments: { AkGameSync: { ulGroup: "state" } },
          AkDecisionTree: {
            pNodes: {
              Node: {
                key: "0",
                pNodes: { Node: { key: "high", audioNodeId: "segment" } },
              },
            },
          },
        },
      ],
      [
        "segment",
        {
          type: "CAkMusicSegment",
          bank: "MUS_Test",
          children: ["layer2", "layer1"],
          fDuration: "1000",
        },
      ],
      ["layer1", { media: ["wem"], pPlaylist: { AkTrackSrcInfo: clip } }],
      ["layer2", { media: ["intro"] }],
    ],
  };
  const other = {
    file: "Other.bnk",
    objects: [["layer1", { media: ["wrong"] }]],
  };
  const run = (banks) => assembleCues(bindings, banks);
  const a = run([other, suite]);
  assert.deepEqual(a, run([suite, other]));
  assert.deepEqual(a.events[0].conditionalBranches, [
    {
      container: "container",
      node: "segment",
      conditions: [["state", "high"]],
    },
  ]);
  assert.deepEqual(a.events[0].directMedia, ["intro", "wem"]);
  assert.deepEqual(
    a.segments[0].tracks.map((t) => t.id),
    ["layer2", "layer1"],
  );
  assert.deepEqual(a.segments[0].tracks[1].clips, [clip]);
  assert.deepEqual(a.objects.container.pRules, rules);
});

test("a container split across banks keeps the children from every copy", async () => {
  const copy = (file, ...children) => ({
    file,
    objects: [
      ["root", { type: "CAkMusicSwitchCntr", children }],
      ...children.map((id) => [id, { type: "CAkMusicRanSeqCntr" }]),
    ],
  });
  const banks = [
    copy("MUS_Music_Global.bnk", "nyx", "pyro"),
    copy("MUS_Music_Stanton.bnk", "stanton", "nyx"),
  ];
  const { objects } = assembleCues(new Map(), banks);
  assert.deepEqual(objects.root.children, ["nyx", "pyro", "stanton"]);
  assert.deepEqual(objects.root.Children, {
    ulNumChilds: "3",
    ulChildID: ["nyx", "pyro", "stanton"],
  });
  assert.deepEqual(banks[0].objects[0][1].children, ["nyx", "pyro"]);
  assert.deepEqual(banks[1].objects[0][1].children, ["stanton", "nyx"]);
  assert.deepEqual(assembleCues(new Map(), banks.reverse()).objects, objects);
});

test("duplicate switch containers across banks do not duplicate conditionalBranches", async () => {
  const bindings = new Map([["ev", [{ name: "Switch event" }]]]);
  const container = () => [
    "sw",
    {
      type: "CAkMusicSwitchCntr",
      children: ["seg"],
      pArguments: { AkGameSync: { ulGroup: "grp" } },
      AkDecisionTree: {
        pNodes: {
          Node: {
            key: "0",
            pNodes: { Node: { key: "val", audioNodeId: "seg" } },
          },
        },
      },
    },
  ];
  const banks = [
    {
      file: "MUS_One.bnk",
      objects: [
        ["ev", { actions: ["act"] }],
        [
          "act",
          {
            type: "CAkActionSetState",
            action: { ulStateGroupID: "grp", ulTargetStateID: "val" },
          },
        ],
        container(),
      ],
    },
    {
      file: "MUS_Two.bnk",
      objects: [container()],
    },
  ];
  const { events } = assembleCues(bindings, banks);
  assert.deepEqual(events[0].conditionalBranches, [
    { container: "sw", node: "seg", conditions: [["grp", "val"]] },
  ]);
});

test("the indexing entry point accepts an in-memory archive without creating export files", async () => {
  const archive = {
    build: "fixture",
    files: new Map([["mods/JukeboxMusic/sample.ogg", {}]]),
    descriptor: () => ({ offset: 123, packed: 4, size: 4, method: 0 }),
  };
  const { catalog } = await buildCatalog(archive);
  assert.equal(catalog.build, "fixture");
  assert.deepEqual(
    catalog.entries["sources/mods/JukeboxMusic/sample.ogg"],
    archive.descriptor(),
  );
  assert.equal(catalog.events[0].name, "sample");
});

test("the catalog retains a stinger outside the suite and its audio tracks", async () => {
  const { objects, ids } = assembleCues(new Map(), [
    { file: "MUS_Theme.bnk", objects: [["root", { pStingers: { CAkStinger: { TriggerID: "t", SegmentID: "s" } } }]] },
    { file: "FX.bnk", objects: [["s", { type: "CAkMusicSegment", children: ["track"] }], ["track", { media: ["wem"] }]] },
  ]);
  assert.ok(objects.s && objects.track);
  assert.ok(ids.has("wem"));
});

test("the catalog retains a suite container's children from other banks", async () => {
  const { objects, segments, ids } = assembleCues(new Map(), [
    { file: "a/MUS_Suite.bnk", objects: [["10", { type: "CAkMusicRanSeqCntr", children: ["20"] }]] },
    {
      file: "a/music_shared.bnk",
      objects: [
        ["20", { type: "CAkMusicSegment", children: ["30"], fDuration: "1000.0" }],
        ["30", { type: "CAkMusicTrack", media: ["99"] }],
        ["40", { type: "CAkMusicTrack", media: ["unrelated"] }],
      ],
    },
  ]);
  assert.deepEqual(Object.keys(objects).sort(), ["10", "20", "30"]);
  assert.deepEqual(segments.map((s) => [s.id, s.tracks.map((t) => t.id)]), [["20", ["30"]]]);
  assert.deepEqual([...ids], ["99"]);
});
