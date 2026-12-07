import test from "node:test";
import assert from "node:assert/strict";
import {
  describeVariations,
  filterVariations,
  adjacentVariation,
  randomVariation,
  createNavHistory,
} from "../public/variation-state.js";
import { matchingCues, filterSharedCues } from "../public/other-cues.js";
import { isMixDirty, resetDraft } from "../public/mix-state.js";
import { Player } from "../public/engine.js";
import { renderMixBar } from "../public/variation-view.js";

// Just enough DOM for renderMixBar.
class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.attrs = {};
    this.className = "";
    this.ownText = "";
  }
  get classList() {
    const node = this;
    const list = () => node.className.split(/\s+/).filter(Boolean);
    const set = (c, on) => {
      const rest = list().filter((x) => x !== c);
      node.className = (on ? [...rest, c] : rest).join(" ");
    };
    return {
      contains: (c) => list().includes(c),
      add: (c) => set(c, true),
      remove: (c) => set(c, false),
      toggle: (c, on = !list().includes(c)) => (set(c, on), on),
    };
  }
  get textContent() {
    return this.ownText + this.children.map((c) => c.textContent).join("");
  }
  set textContent(text) {
    this.ownText = String(text);
    this.children = [];
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  getAttribute(name) {
    return this.attrs[name] ?? null;
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  findAll(test, out = []) {
    for (const c of this.children) {
      if (test(c)) out.push(c);
      c.findAll(test, out);
    }
    return out;
  }
}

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
  const nodes = {
    "seg-42": { parent: ["music"], AkMeterInfo: { fTempo: "90", bMeterInfoFlag: "0" } },
    music: { AkMeterInfo: { fTempo: "128", bMeterInfoFlag: "1" } },
  };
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

test("deleting an unlinked mix takes two clicks, like a linked one", async () => {
  const saved = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new FakeNode(tag),
    querySelector: () => null,
  };
  try {
    const deleted = [];
    const mix = { levels: {}, takes: {}, mutes: [], master: 0 };
    const bar = renderMixBar({
      selected: { id: "cue-open" },
      segment: { id: "s1" },
      choices: ["s1"],
      draft: { ...mix, custom: false },
      records: [
        { id: "r1", cue: "cue-other-build", cueName: "Other", base: "s9", name: "Night", mix },
      ],
      cues: [{ id: "cue-open" }],
      loadedId: null,
      unlinkedOpen: true,
      onToggleUnlinked() {},
      onMode() {},
      onReset() {},
      onSaveNew() {},
      onUpdateLoaded() {},
      onLoadRecord() {},
      onRenameRecord() {},
      onDeleteRecord: (rec) => deleted.push(rec.id),
    });
    const [tray] = bar.findAll((n) => n.classList.contains("unlinked-tray"));
    const [del] = tray.findAll((n) => n.tagName === "BUTTON" && n.textContent === "✕");
    await del.onclick();
    assert.deepEqual(deleted, [], "one click only arms the delete");
    assert.equal(del.textContent, "Sure?");
    await del.onclick();
    assert.deepEqual(deleted, ["r1"]);
  } finally {
    globalThis.document = saved;
  }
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
      "s1",
      {
        id: "s1",
        durationMs: 32000,
        tracks: [
          { id: "t1", clips: [{ sourceID: "a" }] },
          { id: "t2", clips: [{ sourceID: "b" }] },
        ],
      },
    ],
    [
      "s2",
      {
        id: "s2",
        durationMs: 32000,
        tracks: [
          { id: "t3", clips: [{ sourceID: "a" }] },
          { id: "t4", clips: [{ sourceID: "b" }] },
        ],
      },
    ],
    [
      "s3",
      {
        id: "s3",
        durationMs: 60000,
        tracks: [
          { id: "t5", clips: [{ sourceID: "a" }] },
          { id: "t6", clips: [{ sourceID: "c" }] },
        ],
      },
    ],
  ]);
  const nodes = {
    "s2": { parent: ["music"], AkMeterInfo: { fTempo: "90", bMeterInfoFlag: "0" } },
    music: { AkMeterInfo: { fTempo: "120", bMeterInfoFlag: "1" } },
  };
  const cues = [
    { id: "global", name: "Global Music", locations: new Set(), choices: ["s1", "s2", "s3"] },
    { id: "nyx-exact", name: "Nyx · Exact Cue", locations: new Set(["Nyx"]), choices: ["s2"] },
    { id: "pyro-part", name: "Pyro · Partial Cue", locations: new Set(["Pyro"]), choices: ["s3"] },
  ];
  const groups = matchingCues(segs.get("s1"), cues, (id) => segs.get(id), ["s1"], nodes);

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
