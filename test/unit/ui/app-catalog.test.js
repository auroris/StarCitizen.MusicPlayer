import test from "node:test";
import assert from "node:assert/strict";
import { CATALOG_UNAVAILABLE, gameVersionLabel, loadCatalog } from "../../../src/ui/shell/app-catalog.ts";

test("the game version names what is known", () => {
  assert.equal(gameVersionLabel("LIVE", "4.1"), "LIVE / 4.1");
  assert.equal(gameVersionLabel("LIVE", null), "LIVE");
  assert.equal(gameVersionLabel(undefined, ""), "");
});

test("the server build fetches the manifest and the files it names", async () => {
  const files = {
    "catalog.json": { version: 2, build: "4.1", channel: "LIVE", events: "e.json", media: "m.json", objects: "o.json", segments: "s.json", gameSync: "g.json", recordings: "wem" },
    "e.json": [{ name: "Play" }], "m.json": { 1: {} }, "o.json": { 2: {} }, "s.json": [{ id: "s" }], "g.json": { names: {} },
  };
  const asked = [];
  let wem = null;
  const fetch = async (url) => (asked.push(url), { ok: Object.hasOwn(files, url.slice(6)), json: async () => files[url.slice(6)] });
  const loaded = await loadCatalog({
    win: {},
    fetch,
    load: { wemSource: async () => ({ useWemRecordings: (media) => (wem = media) }) },
  });
  assert.deepEqual(asked, ["/data/catalog.json", "/data/e.json", "/data/m.json", "/data/o.json", "/data/s.json", "/data/g.json"]);
  assert.deepEqual(loaded, {
    events: files["e.json"], media: files["m.json"], nodes: files["o.json"], segmentList: files["s.json"],
    gameSync: files["g.json"], channel: "LIVE", build: "4.1", setupComparison: undefined, audioAvailable: true,
  });
  files["catalog.json"].version = 1;
  await assert.rejects(loadCatalog({ win: {}, fetch }), /Unsupported catalog version/);
  assert.equal(wem, files["m.json"], "a .wem catalog is decoded from byte ranges");
  await assert.rejects(loadCatalog({ win: {}, fetch: async () => ({ ok: false }) }), { message: CATALOG_UNAVAILABLE });
});

test("the desktop app and browser build hand their catalog over", async () => {
  const handed = { events: [], media: {}, objects: {}, segments: [], channel: "PTU", build: "x", setupComparison: () => {} };
  const browser = await loadCatalog({ win: { browserMusic: handed } });
  assert.deepEqual(browser, {
    events: [], media: {}, nodes: {}, segmentList: [], gameSync: undefined, channel: "PTU", build: "x",
    setupComparison: handed.setupComparison, audioAvailable: undefined,
  });
  const desktop = await loadCatalog({
    win: { desktopMusic: {} },
    load: { desktopCatalog: async () => ({ desktopCatalog: async () => ({ ...handed, audioAvailable: true }) }) },
  });
  assert.equal(desktop.audioAvailable, true);
});
