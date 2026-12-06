import test from "node:test";
import assert from "node:assert/strict";
import { buildLibrary } from "../public/library.js";

const clip = (sourceID, eventID = "0") => ({
  sourceID,
  eventID,
  trackID: "0",
  fSrcDuration: "5000.0",
});
const segment = (id, ...clips) => ({
  id,
  durationMs: 30000,
  tracks: clips.map((c, i) => ({ id: id + "-" + i, clips: [c] })),
});

test("silent timing segments that only drive game logic are not listed as music", () => {
  const media = {
    filler: { audio: "audio/filler.wav", silent: true },
    theme: { audio: "audio/theme.wav" },
  };
  const segments = new Map(
    [
      // The game's intensity timer: silence plus an event that sets a state.
      segment("hold", clip("filler"), clip("0", "set-combat")),
      segment("wait", clip("filler")),
      segment("music", clip("theme"), clip("filler")),
    ].map((s) => [s.id, s]),
  );
  const nodes = {
    controller: { type: "CAkMusicSwitchCntr", children: ["timer"] },
    timer: { type: "CAkMusicRanSeqCntr", children: ["hold", "wait"] },
    score: { type: "CAkMusicRanSeqCntr", children: ["music", "wait"] },
    hold: { parent: ["timer"] },
    wait: { parent: ["timer"] },
    music: { parent: ["score"] },
    beep: { type: "CAkSound", media: ["filler"] },
  };
  const play = (name, ...roots) => ({
    name,
    actions: roots.map((idExt) => ({ type: "CAkActionPlay", idExt })),
    conditionalBranches: [],
    stingers: [],
    directMedia: ["filler"],
  });
  const library = buildLibrary(
    [
      play("Play_Global_Music", "controller", "score"),
      play("Play_Timer", "beep"),
    ],
    segments,
    nodes,
    media,
  );
  assert.deepEqual(
    library.map((q) => [q.name, q.choices]),
    [["Global Music", ["music"]]],
  );
});

test("music reached by setting a switch is named for the switch values that lead to it", () => {
  const media = { a: {}, b: {}, c: {}, d: {}, e: {} };
  const segments = new Map(
    ["nyxCalm", "nyxFight", "nyxFightAlive", "pyro", "sting"].map((id, i) => [
      id,
      segment(id, clip("abcde"[i])),
    ]),
  );
  const leaf = (key, audioNodeId) => ({ key, audioNodeId });
  const nodes = {
    top: {
      type: "CAkMusicSwitchCntr",
      children: ["nyx", "pyro"],
      pArguments: { AkGameSync: { ulGroup: "system" } },
      AkDecisionTree: {
        pNodes: {
          Node: {
            key: "0",
            pNodes: { Node: [leaf("sysNyx", "nyx"), leaf("sysPyro", "pyro")] },
          },
        },
      },
    },
    nyx: {
      type: "CAkMusicSwitchCntr",
      parent: ["top"],
      children: ["nyxCalm", "nyxFight", "nyxFightAlive"],
      pArguments: { AkGameSync: [{ ulGroup: "life" }, { ulGroup: "mood" }] },
      AkDecisionTree: {
        pNodes: {
          Node: {
            key: "0",
            pNodes: {
              Node: [
                {
                  key: "0",
                  pNodes: {
                    Node: [
                      leaf("calm", "nyxCalm"),
                      leaf("c1", "nyxFight"),
                      leaf("c2", "nyxFight"),
                      leaf("c3", "nyxFight"),
                    ],
                  },
                },
                {
                  key: "alive",
                  pNodes: {
                    Node: [
                      leaf("c1", "nyxFightAlive"),
                      leaf("c2", "nyxFightAlive"),
                      leaf("c3", "nyxFightAlive"),
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    },
    nyxCalm: { parent: ["nyx"] },
    nyxFight: { parent: ["nyx"] },
    nyxFightAlive: { parent: ["nyx"] },
    pyro: { parent: ["top"] },
  };
  const names = {
    system: "SC_Music_PU_StarSystem",
    sysNyx: "MUS_PU_NyxSystem",
    sysPyro: "MUS_PU_PyroSystem",
    life: "MUS_SC_LocalPlayer_Life",
    alive: "LocalPlayer_Alive",
    mood: "MUS_SC_CombatIntensity",
    calm: "Ambient",
    c1: "Combat_1",
    c2: "Combat_2",
    c3: "Combat_3",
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
        "top",
        "nyx",
        "nyxCalm",
        "nyxFight",
        "nyxFightAlive",
        "sting",
      ),
    }),
    event("MUS_Enter_Location_Pyro", { conditionalBranches: branch("pyro") }),
    event("Play_Global_Music", {
      actions: [{ type: "CAkActionPlay", idExt: "top" }],
    }),
    event("MUS_Trigger_Victory", { stingers: [{ SegmentID: "sting" }] }),
  ];
  const library = buildLibrary(events, segments, nodes, media, names);
  assert.deepEqual(Object.fromEntries(library.map((q) => [q.id, q.name])), {
    // What an event plays keeps the event's name, as does a stinger.
    top: "Global Music",
    sting: "Trigger Victory",
    nyx: "Nyx System",
    pyro: "Pyro System",
    nyxCalm: "Nyx System · Ambient",
    // Several values of one switch shorten to what they share, and a routine
    // value only appears where it tells two entries apart.
    nyxFight: "Nyx System · Combat",
    nyxFightAlive: "Nyx System · Combat · Local Player Alive",
  });
  assert.deepEqual(
    [...library.find((q) => q.id === "nyxCalm").locations],
    ["Nyx"],
  );
  // Without readable names the event names remain.
  assert.equal(
    buildLibrary(events, segments, nodes, media).find((q) => q.id === "nyx")
      .name,
    "Internal Set State Combat 1",
  );
});
