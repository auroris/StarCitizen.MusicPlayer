import test from "node:test";
import assert from "node:assert/strict";
import {
  shortBankName,
  savedCounts,
  emptyVariationFilter,
  filterVariations,
} from "../public/variation-state.js";
import {
  formatSummary,
  countLabel,
  variationBarModel,
  hasActiveFilter,
  cueTabFacets,
  variationRowModel,
  jumpTarget,
  sharedItemModel,
  sharedVersionTitle,
  mixBarModel,
  missingMixRefs,
  validateMixName,
} from "../public/variation-model.js";
import { renderRepairBanner, renderVariationPanel, renderVersionsPane } from "../public/variation-view.js";
import { withFakeDom } from "./helpers/fake-dom.js";

const item = (n, extra = {}) => ({
  index: n - 1,
  number: n,
  id: "s" + n,
  durationMs: 65000,
  layers: 2,
  altTakeLayers: 0,
  bpm: 0,
  bank: "",
  shortBank: "",
  markers: [],
  savedCount: 0,
  hasDraft: false,
  searchText: String(n),
  ...extra,
});

test("shortBankName drops the music prefix and underscores", () => {
  for (const [bank, short] of [
    ["MUS_Pyro_Space", "Pyro Space"],
    ["ENVP_Music_Nyx", "Nyx"],
    ["enva_music_Stanton_Calm", "Stanton Calm"],
    ["MXGS_Arena", "Arena"],
    ["Other_Bank", "Other Bank"],
    ["", ""],
    [undefined, ""],
  ])
    assert.equal(shortBankName(bank), short, String(bank));
});

test("savedCounts counts per cue by default, or per any key", () => {
  const records = [
    { cue: "a", base: "s1" },
    { cue: "a", base: "s2" },
    { cue: "b", base: "s1" },
  ];
  assert.deepEqual([...savedCounts(records)], [["a", 2], ["b", 1]]);
  assert.deepEqual([...savedCounts(records, (r) => r.base)], [["s1", 2], ["s2", 1]]);
  assert.equal(savedCounts([]).size, 0);
});

test("emptyVariationFilter is a fresh filter that hides nothing", () => {
  const f = emptyVariationFilter();
  assert.equal(hasActiveFilter(f), false);
  assert.notEqual(f, emptyVariationFilter(), "a new object each call");
  const items = [item(1), item(2)];
  assert.deepEqual(filterVariations(items, f), items);
});

test("hasActiveFilter notices every narrowing and a non-default sort", () => {
  const base = emptyVariationFilter();
  for (const patch of [
    { query: "x" },
    { bank: "b" },
    { layers: "multi" },
    { length: "short" },
    { onlySaved: true },
    { sort: "duration-desc" },
  ])
    assert.equal(hasActiveFilter({ ...base, ...patch }), true, JSON.stringify(patch));
  assert.equal(hasActiveFilter({ ...base, sort: "" }), false);
});

test("countLabel says the total, or how many of it match", () => {
  assert.equal(countLabel(1, 1, "version"), "1 version");
  assert.equal(countLabel(3, 3, "cue"), "3 cues");
  assert.equal(countLabel(0, 0, "cue"), "0 cues");
  assert.equal(countLabel(2, 9, "version"), "2 of 9");
});

test("formatSummary shows length, layers, alt takes and tempo", () => {
  assert.equal(formatSummary(item(1)), "1:05 · 2L");
  assert.equal(formatSummary(item(1, { altTakeLayers: 1, bpm: 120 })), "1:05 · 2L+ · 120 BPM");
});

test("variationBarModel picks pills, a trigger or a single line by version count", () => {
  const make = (count, extra = {}) => {
    const items = Array.from({ length: count }, (_, i) => item(i + 1));
    return variationBarModel({
      choices: items.map((x) => x.id),
      items,
      segment: { id: "s1" },
      current: items[0],
      paneOpen: false,
      paneTab: "cue",
      ...extra,
    });
  };
  const single = make(1);
  assert.equal(single.layout, "single");
  assert.equal(single.inlineMeta, "1 version · 1:05 · 2L");
  assert.equal(single.listButton, null);
  assert.deepEqual(single.pills, []);

  const pills = make(8);
  assert.equal(pills.layout, "pills");
  assert.equal(pills.pills.length, 8);
  assert.equal(pills.pills[0].className, "var-pill active");
  assert.equal(pills.pills[1].className, "var-pill");
  assert.equal(pills.pills[0].title, "Version #1 · 1:05 · 2L");
  assert.equal(pills.inlineMeta, "1:05 · 2L");
  assert.equal(pills.listButton.title, "Inspect all 8 versions in this cue");
  assert.equal(pills.trigger, null);

  const trigger = make(9, { paneOpen: true });
  assert.equal(trigger.layout, "trigger");
  assert.equal(trigger.inlineMeta, null);
  assert.equal(trigger.listButton, null);
  assert.deepEqual(trigger.trigger, {
    className: "var-trigger active-chip",
    title: "Browse all 9 versions in this cue",
    num: "#1 / 9",
    meta: "· 1:05 · 2L",
    caret: "◂",
  });
  assert.equal(make(9).trigger.caret, "▸");
});

test("variationBarModel marks mixed pills and titles the history and Shared buttons", () => {
  const items = [item(1, { shortBank: "Nyx" }), item(2, { savedCount: 1 }), item(3, { hasDraft: true })];
  const m = variationBarModel({
    choices: items.map((x) => x.id),
    items,
    segment: { id: "s2" },
    current: items[1],
    paneOpen: true,
    paneTab: "shared",
    sharedCount: 1,
    history: {
      canBack: true,
      canForward: false,
      previous: { cueName: "Calm", total: 3, number: 2 },
      next: null,
    },
  });
  assert.equal(m.pills[0].title, "Version #1 · 1:05 · 2L · Nyx");
  assert.equal(m.pills[1].className, "var-pill active has-mix");
  assert.equal(m.pills[2].className, "var-pill has-mix");
  assert.deepEqual(m.history, {
    backDisabled: false,
    backTitle: "Back to Calm (#2) (Alt+←)",
    forwardDisabled: true,
    forwardTitle: "Forward (Alt+→)",
  });
  assert.equal(m.sharedTabOpen, true);
  assert.equal(m.cueTabOpen, false);
  assert.deepEqual(m.sharedButton, {
    className: "ghost-btn var-pane-btn active-chip",
    disabled: false,
    title: "Show 1 other cue sharing audio with this version",
    count: "1",
  });

  const none = variationBarModel({
    choices: ["s1"],
    items: [item(1)],
    segment: { id: "s1" },
    current: item(1),
    history: { canBack: false, canForward: false },
  });
  assert.equal(none.history, null);
  assert.equal(none.sharedButton.disabled, true);
  assert.equal(none.sharedButton.title, "No other cues share audio with this version");
});

test("cueTabFacets derives banks and offers only the options that apply", () => {
  const plain = cueTabFacets([item(1), item(2)], emptyVariationFilter());
  assert.equal(plain.showFilters, false);
  assert.equal(plain.showLocate, false);
  assert.equal(plain.bankOptions, null);
  assert.equal(plain.singleBank, "");
  assert.deepEqual(plain.layerOptions.map(([, v]) => v), ["", "multi", "single"]);
  assert.deepEqual(plain.sortOptions.map(([, v]) => v), ["index", "duration-desc", "duration-asc", "layers-desc"]);
  assert.deepEqual(plain.lengthOptions[2], ["0:30 – 2:00", "medium"]);

  const filtered = cueTabFacets([item(1)], { ...emptyVariationFilter(), query: "x" });
  assert.equal(filtered.showFilters, true, "an active filter keeps its controls");

  const many = Array.from({ length: 9 }, (_, i) =>
    item(i + 1, {
      bank: i % 2 ? "MUS_Pyro_Space" : "MUS_Nyx",
      shortBank: i % 2 ? "Pyro Space" : "Nyx",
      altTakeLayers: i === 3 ? 1 : 0,
      bpm: i === 4 ? 90 : 0,
      savedCount: i === 5 ? 1 : 0,
    }),
  );
  const f = cueTabFacets(many, emptyVariationFilter());
  assert.equal(f.showFilters, true);
  assert.equal(f.showLocate, true);
  assert.deepEqual(f.banks, ["MUS_Nyx", "MUS_Pyro_Space"]);
  assert.deepEqual(f.bankOptions, [
    ["All banks (2)", ""],
    ["Nyx", "MUS_Nyx"],
    ["Pyro Space", "MUS_Pyro_Space"],
  ]);
  assert.equal(f.anySaved && f.anyTakes && f.anyBpm, true);
  assert.deepEqual(f.layerOptions.at(-1), ["Alt takes", "takes"]);
  assert.deepEqual(f.sortOptions.at(-1), ["Tempo", "bpm-desc"]);

  const one = cueTabFacets([item(1, { bank: "MUS_Nyx", shortBank: "Nyx" })], emptyVariationFilter());
  assert.equal(one.singleBank, "Nyx");
});

test("variationRowModel builds a row's text, tempo column, badge and note", () => {
  const plain = variationRowModel(item(3));
  assert.deepEqual(plain, {
    title: "Version #3 · 1:05 · 2L",
    num: "#3",
    duration: "1:05",
    layers: "2L",
    bpm: null,
    badge: null,
    note: "",
  });
  const rich = variationRowModel(
    item(4, { altTakeLayers: 1, bpm: 128, shortBank: "Nyx", markers: ["Boss", "Intro"], savedCount: 2 }),
    { anyBpm: true, multiBank: true },
  );
  assert.equal(rich.title, "Version #4 · 1:05 · 2L+ · 128 BPM · Nyx · Boss, Intro");
  assert.equal(rich.layers, "2L+");
  assert.equal(rich.bpm, "128 BPM");
  assert.deepEqual(rich.badge, { text: "★2", title: "2 saved mix(es)" });
  assert.equal(rich.note, "Boss, Intro", "markers win over the bank");
  assert.equal(variationRowModel(item(5), { anyBpm: true }).bpm, "", "an empty tempo cell");
  assert.deepEqual(variationRowModel(item(5, { hasDraft: true })).badge, { text: "•", title: "Unsaved mix draft" });
  assert.equal(variationRowModel(item(6, { shortBank: "Nyx" }), { multiBank: true }).note, "Nyx");
  assert.equal(variationRowModel(item(6), { multiBank: true }).note, "s6", "falls back to the id");
});

test("jumpTarget: Enter jumps to a version number, else to the first match", () => {
  const items = [item(1), item(2), item(12)];
  for (const [query, matched, expected] of [
    ["12", [], "s12"],
    ["#2", [], "s2"],
    [" #1 ", [items[2]], "s1"],
    ["7", [items[2]], "s12"],
    ["7", [], null],
    ["boss", [items[1], items[2]], "s2"],
    ["", [], null],
  ])
    assert.equal(jumpTarget(query, items, matched), expected, JSON.stringify(query));
});

test("sharedItemModel and sharedVersionTitle describe a cue sharing audio", () => {
  const cue = { name: "Nyx", choices: ["a", "b"] };
  const v = { number: 2, shared: 3, exact: false, durationMs: 30000, layers: 2, bpm: 100 };
  assert.deepEqual(sharedItemModel(cue, v, 4), {
    title: "Nyx · Version #2 · 3 of 4 stems shared",
    match: "3/4",
    sub: "#2 / 2 · 0:30 · 2L · 100 BPM",
  });
  const single = sharedItemModel({ name: "Pyro", choices: ["a"] }, { number: 1, shared: 4, exact: true }, 4);
  assert.deepEqual(single, { title: "Pyro · 4 of 4 stems shared", match: "Exact", sub: "" });
  assert.equal(sharedVersionTitle(cue, v, 4), "Nyx · Version #2 · 3 of 4 stems shared");
});

test("mixBarModel finds the loaded mix, dirtiness, chip labels and unlinked mixes", () => {
  const mix = { levels: {}, takes: {}, mutes: [], master: 0 };
  const records = [
    { id: "r1", cue: "c", base: "s1", name: "Calm", mix },
    { id: "r2", cue: "c", base: "s2", name: "Loud", mix },
    { id: "r3", cue: "c", base: "gone", name: "Old", mix },
    { id: "r4", cue: "missing", base: "x", name: "Lost", mix },
  ];
  const base = {
    selected: { id: "c" },
    segment: { id: "s1" },
    choices: ["s1", "s2"],
    records,
    cues: [{ id: "c" }],
  };
  const clean = mixBarModel({ ...base, draft: { ...mix, custom: false }, loadedId: null });
  assert.deepEqual(clean.cueSaved.map((r) => r.id), ["r1", "r2", "r3"]);
  assert.deepEqual(clean.unlinked.map((r) => r.id), ["r4"]);
  assert.equal(clean.activeRecord, null);
  assert.equal(clean.dirty, false);
  assert.deepEqual(clean.modes.map((m) => [m.label, m.on]), [["Original", true], ["Custom", false]]);
  assert.equal(clean.showReset, false);
  assert.equal(clean.saveLabel, "+ Save mix");
  assert.equal(clean.unlinkedLabel, "⚠ 1 unlinked");
  assert.deepEqual(
    clean.chips.map((c) => [c.label, c.title]),
    [
      ["Calm", "Calm · Version #1"],
      ["Loud (#2)", "Loud · Version #2"],
      ["Old", "Old · Missing version"],
    ],
  );

  const edited = mixBarModel({ ...base, draft: { ...mix, master: -3, custom: true }, loadedId: "r1" });
  assert.equal(edited.activeRecord.id, "r1");
  assert.equal(edited.dirty, true);
  assert.deepEqual(edited.modes.map((m) => [m.label, m.on]), [["Original", false], ["Custom •", true]]);
  assert.equal(edited.showReset, true);
  assert.equal(edited.saveLabel, "+ Save as…");
  assert.deepEqual(edited.chips.map((c) => [c.active, c.showUpdate]), [[true, true], [false, false], [false, false]]);

  const lost = mixBarModel({ ...base, records: records.slice(3), draft: { ...mix, custom: true }, loadedId: "r4" });
  assert.equal(lost.activeRecord.id, "r4", "an unlinked mix can be the loaded one");
  assert.equal(lost.dirty, false);
  assert.equal(mixBarModel({ ...base, records: [], draft: mix, loadedId: null }).unlinkedLabel, "");
});

const segment = {
  tracks: [
    { id: "t1", clips: [{ sourceID: "m1", trackID: "0" }, { sourceID: "m2", trackID: "1" }] },
    { id: "t2", clips: [{ sourceID: "m3", trackID: "0" }] },
  ],
};
const media = { m1: {}, m2: {}, m3: {} };

test("missingMixRefs lists layers the segment lacks and takes no longer there", () => {
  const draft = {
    sourceTracks: ["t1", "old1"],
    levels: { t1: -3, old2: -1 },
    takes: { t1: "1", t2: "5", old3: "0" },
    mutes: ["old1", "old4"],
  };
  const { missingLayers, missingTakes } = missingMixRefs(segment, draft, media);
  assert.deepEqual(missingLayers, ["old1", "old2", "old3", "old4"]);
  assert.deepEqual(missingTakes.map((x) => [x.track.id, x.index, x.subs]), [["t2", 1, ["0"]]]);

  const fine = missingMixRefs(segment, { levels: {}, takes: { t1: "1" }, mutes: [] }, media);
  assert.deepEqual(fine, { missingLayers: [], missingTakes: [] });
});

test("validateMixName rejects blanks and duplicates, and closes for a stale cue", () => {
  const lookup = (name) => (name === "Calm" ? { id: "r1" } : null);
  const opts = { isCurrent: () => true, lookup, initialId: undefined };
  assert.deepEqual(validateMixName("   ", opts), { action: "invalid", message: "Enter a mix name." });
  assert.deepEqual(validateMixName("Calm", opts), {
    action: "invalid",
    message: "A mix with this name already exists on this cue.",
  });
  assert.deepEqual(validateMixName(" Calm ", { ...opts, initialId: "r1" }), {
    action: "save",
    name: "Calm",
    existing: { id: "r1" },
  }, "renaming a mix to its own name is fine");
  assert.deepEqual(validateMixName(" Night ", opts), { action: "save", name: "Night", existing: null });
  assert.deepEqual(validateMixName("Night", { ...opts, isCurrent: () => false }), { action: "close" });
  assert.deepEqual(validateMixName("", { ...opts, isCurrent: () => false }).action, "invalid",
    "a blank name is reported before the cue is checked");
});

test("renderRepairBanner offers a fix per missing layer and take, or nothing", () =>
  withFakeDom(() => {
    const calls = [];
    const handlers = {
      onRebase: (r) => calls.push(["rebase", r.name]),
      onReassign: (from, to) => calls.push(["reassign", from, to]),
      onTake: (id) => calls.push(["take", id]),
    };
    assert.equal(
      renderRepairBanner({ segment, media, draft: { levels: {}, takes: {}, mutes: [] }, repair: null, ...handlers }),
      null,
    );
    const banner = renderRepairBanner({
      segment,
      media,
      draft: { levels: { gone: -2 }, takes: { t2: "9" }, mutes: [] },
      repair: { name: "Calm", base: "s9" },
      ...handlers,
    });
    assert.equal(banner.className, "repair-banner");
    assert.equal(banner.children[0].textContent, 'Saved mix "Calm" references unavailable segment s9.');
    const select = banner.querySelector('select[aria-label="Missing layer gone"]');
    assert.deepEqual(select.children.map((o) => o.textContent), ["Assign to layer…", "Layer 1", "Layer 2"]);
    select.value = "t2";
    select.onchange();
    const take = banner.findAll((n) => n.tagName === "BUTTON").find((b) => b.textContent === "Reset missing take on L2");
    take.click();
    banner.querySelector("button.primary").click();
    return new Promise((resolve) => setTimeout(resolve)).then(() => {
      assert.deepEqual(calls, [["reassign", "gone", "t2"], ["take", "t2"], ["rebase", "Calm"]]);
    });
  }));

test("renderVariationPanel builds pills for short cues and a trigger for long ones", () =>
  withFakeDom(() => {
    const segs = (n) => Array.from({ length: n }, (_, i) => "s" + (i + 1));
    const render = (choices) =>
      renderVariationPanel({
        choices,
        segment: { id: "s1" },
        cueId: "c",
        resolve: (id) => ({ id, durationMs: 5000, tracks: [] }),
        nodes: {},
        media: {},
        records: [],
        drafts: new Map(),
        paneOpen: false,
        paneTab: "cue",
        onOpenPane() {},
        onSelect() {},
      });
    const short = render(segs(3));
    assert.deepEqual(short.querySelectorAll(".var-pill").map((p) => p.textContent), ["1", "2", "3"]);
    assert.equal(short.querySelector(".var-pill.active").textContent, "1");
    assert.equal(short.querySelector(".var-inline-meta").textContent, "0:05 · 0L");
    assert.equal(short.querySelector(".var-pane-btn").title, "Inspect all 3 versions in this cue");
    const long = render(segs(9));
    assert.equal(long.querySelector(".var-pill"), null);
    assert.equal(long.querySelector(".var-trigger-num").textContent, "#1 / 9");
    assert.equal(long.querySelector(".var-inline-meta"), null);
    const one = render(segs(1));
    assert.equal(one.querySelector(".var-inline-meta").textContent, "1 version · 0:05 · 0L");
    assert.equal(one.querySelector(".icon-btn"), null, "no previous/next for a single version");
  }));

test("the Versions pane filters rows, resets the filter and jumps on Enter", () =>
  withFakeDom(() => {
    const choices = Array.from({ length: 10 }, (_, i) => "s" + (i + 1));
    const selected = [];
    const filter = emptyVariationFilter();
    const pane = document.createElement("aside");
    document.body.append(pane);
    const render = () =>
      renderVersionsPane(pane, {
        choices,
        segment: { id: "s1" },
        cueId: "c",
        resolve: (id) => ({
          id,
          durationMs: (id === "s4" ? 150 : 10) * 1000,
          bank: id === "s2" ? "MUS_Nyx" : "MUS_Pyro",
          tracks: [],
        }),
        nodes: {},
        media: {},
        records: [],
        drafts: new Map(),
        tab: "cue",
        shared: [],
        filter,
        onSelectTab() {},
        onClose() {},
        onSelect: (id) => selected.push(id),
        onOpenCue() {},
        onSharedQuery() {},
      });
    render();
    const rows = () => pane.querySelectorAll(".var-row").map((r) => r.querySelector(".vr-num").textContent);
    assert.equal(rows().length, 10);
    assert.equal(pane.querySelector(".vp-count").textContent, "10 versions");
    assert.equal(pane.querySelector(".var-row").querySelector(".vr-meta").textContent, "Pyro", "several banks: the bank is the note");
    const bank = pane.querySelector('select[aria-label="Filter by soundbank"]');
    assert.deepEqual(bank.children.map((o) => o.textContent), ["All banks (2)", "Nyx", "Pyro"]);

    const length = pane.querySelector('select[aria-label="Filter by duration"]');
    length.value = "long";
    length.onchange();
    assert.deepEqual(rows(), ["#4"]);
    assert.equal(pane.querySelector(".vp-count").textContent, "1 of 10");

    const search = pane.querySelector("input.var-search");
    search.value = "7";
    search.onkeydown({ key: "Enter", preventDefault() {} });
    assert.deepEqual(selected, ["s7"], "a version number jumps even when filtered out");

    const reset = pane.findAll((n) => n.tagName === "BUTTON").find((b) => b.textContent === "Reset");
    return Promise.resolve(reset.click()).then(() => {
      assert.deepEqual(filter, emptyVariationFilter());
      assert.equal(length.value, "");
      assert.equal(rows().length, 10);
      assert.equal(document.activeElement, search, "focus returns to the search box");
      search.value = "zzz";
      search.oninput();
      assert.equal(pane.querySelector(".var-empty").textContent, "No matching versions.");
      search.onkeydown({ key: "Enter", preventDefault() {} });
      assert.deepEqual(selected, ["s7"], "nothing to jump to");
    });
  }));
