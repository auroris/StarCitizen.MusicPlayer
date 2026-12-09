import test from "node:test";
import assert from "node:assert/strict";
import { selectionDownload } from "../../../src/export/library-download.ts";

const player = (time = 0) => ({
  ctx: { currentTime: time },
  settings: { names: {} },
  sync: { groups: { g: "1" }, parameters: {} },
  audio: "store",
});
const selection = (over = {}) => ({
  selected: { name: "Theme" },
  segment: { id: "s2" },
  choices: ["s1", "s2"],
  draft: { custom: false },
  variants: { t: "a" },
  ...over,
});

test("a segment downloads as a mix of what plays now, numbered among its versions", () => {
  const mix = { levels: { t: -3 } };
  const sel = selection();
  const options = selectionDownload({ selection: sel, media: {}, nodes: {}, player: player(), mix });
  assert.equal(options.name, "Theme - Variation 2");
  assert.equal(options.path, undefined);
  assert.equal(options.segment, sel.segment);
  assert.deepEqual(options.variants, sel.variants);
  assert.notEqual(options.variants, sel.variants, "a copy");
  assert.deepEqual(options.mix, mix);
  assert.notEqual(options.mix, mix, "a copy");
  assert.deepEqual(options.sync.groups, { g: "1" });
  assert.equal(options.audio, "store");
});

test("a recording plays unmixed downloads as itself, unless the mix was changed", () => {
  const media = { 42: { audio: "audio/42.wav", channels: 6 } };
  const sel = selection({ segment: { id: "part:42" }, choices: ["part:42"] });
  const options = selectionDownload({ selection: sel, media, nodes: {}, player: player(), mix: {} });
  assert.deepEqual([options.name, options.path, options.channels], ["Theme", "audio/42.wav", 6]);
  sel.draft.custom = true;
  const mixed = selectionDownload({ selection: sel, media, nodes: {}, player: player(), mix: {} });
  assert.deepEqual([mixed.path, mixed.channels], [null, undefined]);
});

test("nothing with audio, nothing to download", () => {
  const sel = selection({ segment: null, choices: [] });
  assert.equal(selectionDownload({ selection: sel, media: {}, nodes: {}, player: player(), mix: {} }), null);
  sel.selected.audio = "file.ogg";
  assert.equal(selectionDownload({ selection: sel, media: {}, nodes: {}, player: player(), mix: {} }).path, "file.ogg");
});
