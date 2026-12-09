import test from "node:test";
import assert from "node:assert/strict";
import { buildLibrary, bankLabel, switchPathNames } from "../../../src/catalog/library.ts";

test("a switch can identify a cue by playing silence for its other value", () => {
  const nodes = {
    1: {
      pArguments: { AkGameSync: { ulGroup: 10 } },
      AkDecisionTree: { pNodes: { Node: { key: 0, pNodes: { Node: [
        { key: 11, audioNodeId: 20 }, { key: 12, audioNodeId: 0 },
      ] } } } },
    },
    20: { parent: [1] },
  };
  const labels = switchPathNames(nodes, { 10: "Mood", 11: "Combat", 12: "Quiet" });
  assert.deepEqual(labels(20), ["Combat"]);
});

const clip = (sourceID, eventID = 0) => ({
  sourceID,
  eventID,
  trackID: 0,
  fSrcDuration: 5000,
});
const segment = (id, ...clips) => ({
  id,
  durationMs: 30000,
  tracks: clips.map((c, i) => ({ id: 100 * id + i, clips: [c] })),
});

test("silent timing segments that only drive game logic are not listed as music", () => {
  const ids = {
    hold: 1, wait: 2, music: 3, controller: 4, timer: 5, score: 6,
    beep: 7, filler: 8, theme: 9, set_combat: 10,
  };
  const media = {
    [ids.filler]: { audio: "audio/filler.wav", silent: true },
    [ids.theme]: { audio: "audio/theme.wav" },
  };
  const segments = new Map(
    [
      // The game's intensity [ids.timer]: silence plus an event that sets a state.
      segment(ids.hold, clip(ids.filler), clip(0, ids.set_combat)),
      segment(ids.wait, clip(ids.filler)),
      segment(ids.music, clip(ids.theme), clip(ids.filler)),
    ].map((s) => [s.id, s]),
  );
  const nodes = {
    [ids.controller]: { type: "CAkMusicSwitchCntr", children: [ids.timer] },
    [ids.timer]: { type: "CAkMusicRanSeqCntr", children: [ids.hold, ids.wait] },
    [ids.score]: { type: "CAkMusicRanSeqCntr", children: [ids.music, ids.wait] },
    [ids.hold]: { parent: [ids.timer] },
    [ids.wait]: { parent: [ids.timer] },
    [ids.music]: { parent: [ids.score] },
    [ids.beep]: { type: "CAkSound", media: [ids.filler] },
  };
  const play = (name, ...roots) => ({
    name,
    actions: roots.map((idExt) => ({ type: "CAkActionPlay", idExt })),
    conditionalBranches: [],
    stingers: [],
    directMedia: [ids.filler],
  });
  const library = buildLibrary(
    [
      play("Play_Global_Music", ids.controller, ids.score),
      play("Play_Timer", ids.beep),
    ],
    segments,
    nodes,
    media,
  );
  assert.deepEqual(
    library.map((q) => [q.name, q.choices]),
    [["Global Music", [ids.music]]],
  );
});

test("music reached by setting a switch is named for the switch values that lead to it", () => {
  const ids = {
    nyxCalm: 1, nyxFight: 2, nyxFightAlive: 3, pyro: 4, sting: 5, top: 6,
    nyx: 7, system: 8, life: 9, mood: 10, sysNyx: 11, sysPyro: 12,
    alive: 13, calm: 14, c1: 15, c2: 16, c3: 17,
  };
  const media = { 21: {}, 22: {}, 23: {}, 24: {}, 25: {} };
  const segments = new Map(
    [ids.nyxCalm, ids.nyxFight, ids.nyxFightAlive, ids.pyro, ids.sting].map((id, i) => [
      id,
      segment(id, clip(21 + i)),
    ]),
  );
  const leaf = (key, audioNodeId) => ({ key, audioNodeId });
  const nodes = {
    [ids.top]: {
      type: "CAkMusicSwitchCntr",
      children: [ids.nyx, ids.pyro],
      pArguments: { AkGameSync: { ulGroup: ids.system } },
      AkDecisionTree: {
        pNodes: {
          Node: {
            key: 0,
            pNodes: { Node: [leaf(ids.sysNyx, ids.nyx), leaf(ids.sysPyro, ids.pyro)] },
          },
        },
      },
    },
    [ids.nyx]: {
      type: "CAkMusicSwitchCntr",
      parent: [ids.top],
      children: [ids.nyxCalm, ids.nyxFight, ids.nyxFightAlive],
      pArguments: { AkGameSync: [{ ulGroup: ids.life }, { ulGroup: ids.mood }] },
      AkDecisionTree: {
        pNodes: {
          Node: {
            key: 0,
            pNodes: {
              Node: [
                {
                  key: 0,
                  pNodes: {
                    Node: [
                      leaf(ids.calm, ids.nyxCalm),
                      leaf(ids.c1, ids.nyxFight),
                      leaf(ids.c2, ids.nyxFight),
                      leaf(ids.c3, ids.nyxFight),
                    ],
                  },
                },
                {
                  key: ids.alive,
                  pNodes: {
                    Node: [
                      leaf(ids.c1, ids.nyxFightAlive),
                      leaf(ids.c2, ids.nyxFightAlive),
                      leaf(ids.c3, ids.nyxFightAlive),
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    },
    [ids.nyxCalm]: { parent: [ids.nyx] },
    [ids.nyxFight]: { parent: [ids.nyx] },
    [ids.nyxFightAlive]: { parent: [ids.nyx] },
    [ids.pyro]: { parent: [ids.top] },
  };
  const names = {
    [ids.system]: "SC_Music_PU_StarSystem",
    [ids.sysNyx]: "MUS_PU_NyxSystem",
    [ids.sysPyro]: "MUS_PU_PyroSystem",
    [ids.life]: "MUS_SC_LocalPlayer_Life",
    [ids.alive]: "LocalPlayer_Alive",
    [ids.mood]: "MUS_SC_CombatIntensity",
    [ids.calm]: "Ambient",
    [ids.c1]: "Combat_1",
    [ids.c2]: "Combat_2",
    [ids.c3]: "Combat_3",
  };
  const event = (name, extra) => ({
    name,
    actions: [],
    conditionalBranches: [],
    stingers: [],
    directMedia: [],
    ...extra,
  });
  const branch = (...ids) => ids.map((node) => ({ node, conditions: [] }));
  const events = [
    // An internal event that sets a state reaches most of the hierarchy.
    event("Internal_Set_State_Combat_1", {
      conditionalBranches: branch(
        ids.top,
        ids.nyx,
        ids.nyxCalm,
        ids.nyxFight,
        ids.nyxFightAlive,
        ids.sting,
      ),
    }),
    event("MUS_Enter_Location_Pyro", { conditionalBranches: branch(ids.pyro) }),
    event("Play_Global_Music", {
      actions: [{ type: "CAkActionPlay", idExt: ids.top }],
    }),
    event("MUS_Trigger_Victory", { stingers: [{ SegmentID: ids.sting }] }),
  ];
  const library = buildLibrary(events, segments, nodes, media, names);
  assert.deepEqual(Object.fromEntries(library.map((q) => [q.id, q.name])), {
    // What an event plays keeps the event's name, as does a stinger.
    [ids.sting]: "Trigger Victory",
    [ids.pyro]: "Pyro System",
    [ids.nyxCalm]: "Nyx System · Ambient",
    // Several values of one switch shorten to what they share, and a routine
    // value only appears where it tells two entries apart.
    [ids.nyxFight]: "Nyx System · Combat",
    [ids.nyxFightAlive]: "Nyx System · Combat · Local Player Alive",
  });
  assert.deepEqual(
    [...library.find((q) => q.id === ids.nyxCalm).locations],
    ["Nyx"],
  );
  // Without readable names the event names remain.
  assert.equal(
    buildLibrary(events, segments, nodes, media).find((q) => q.id === ids.nyxCalm)
      .name,
    "Internal Set State Combat 1",
  );
});

test("recordings only sound objects play, which no event or segment reaches, are ambience named for their bank", () => {
  const media = Object.fromEntries([5, 6, 7, 8, 9, 10].map((id) => [id, { audio: "audio/" + id + ".wav" }]));
  const nodes = {
    100: { type: "CAkActorMixer", children: [101, 104, 105, 106] },
    101: { type: "CAkRanSeqCntr", parent: [100], children: [102, 103] },
    102: { type: "CAkSound", bank: "ENVP_RoomTone", media: [7], parent: [101] },
    103: { type: "CAkSound", bank: "ENVP_RoomTone", media: [6], parent: [101] },
    104: { type: "CAkSound", bank: "ENVP_RoomTone", media: [10], parent: [100] },
    105: { type: "CAkSound", bank: "ENVA_Drones", media: [5], parent: [100] },
    // A recording a music track also holds is not ambience.
    106: { type: "CAkSound", bank: "ENVA_Drones", media: [9], parent: [100] },
    107: { type: "CAkMusicTrack", media: [9, 8] },
  };
  const library = buildLibrary([], new Map(), nodes, media);
  assert.deepEqual(
    library.map((q) => [q.id, q.name, q.choices, [...q.locations]]),
    [
      ["part:5", "Drones 1", ["part:5"], ["Ambience"]],
      [101, "Room Tone 1", ["part:6", "part:7"], ["Ambience"]],
      ["part:10", "Room Tone 2", ["part:10"], ["Ambience"]],
      ["part:8", "Recording 8", ["part:8"], []],
      ["part:9", "Recording 9", ["part:9"], []],
    ],
  );
});

test("a bank's label drops a short capitals tag and spaces its words", () => {
  assert.equal(bankLabel("ENVP_RoomTone"), "Room Tone");
  assert.equal(bankLabel("ENVA_PU_Stanton_ArcCorp"), "PU Stanton Arc Corp");
  assert.equal(bankLabel("Ambient_Hall"), "Ambient Hall");
  assert.equal(bankLabel("SFX"), "SFX");
  assert.equal(bankLabel(undefined), "Ambience");
});
