import test from "node:test";
import assert from "node:assert/strict";
import { createCatalog } from "../../../src/state/catalog.ts";

const cue = (id, locations = []) => ({ id, name: id, locations: new Set(locations), choices: ["a"] });

test("the catalog store loads, then shows its cues, version and location options", () => {
  const catalog = createCatalog();
  assert.equal(catalog.status.value, "loading");
  catalog.data.cues = [cue("a", ["Nyx"]), cue("b", ["Pyro"])];
  catalog.data.audioAvailable = false;
  catalog.loaded({ version: "LIVE 4.0" });
  assert.deepEqual([catalog.status.value, catalog.gameVersion.value, catalog.audioAvailable.value], ["ready", "LIVE 4.0", false]);
  assert.equal(catalog.cues.value, catalog.data.cues);
  assert.deepEqual(catalog.regionOptions.value.map((o) => o.value), ["", "Nyx", "Pyro"]);
});

test("a catalog with no music is empty; a failure before loading is an error, after it only a message", () => {
  const empty = createCatalog();
  empty.loaded({ version: "x" });
  assert.equal(empty.status.value, "empty");
  const failing = createCatalog();
  failing.failed("No archive");
  assert.deepEqual([failing.status.value, failing.error.value], ["error", "No archive"]);
  empty.failed("later");
  assert.deepEqual([empty.status.value, empty.error.value], ["empty", "later"]);
});

test("a host that needs an archive waits for one; once picked the music is on its way", () => {
  const catalog = createCatalog();
  catalog.needArchive();
  assert.equal(catalog.status.value, "needs-archive");
  catalog.picked();
  assert.equal(catalog.status.value, "loading");
  catalog.picked();
  assert.equal(catalog.status.value, "loading");
});

test("the index card's state: begun, staged, stepped and ended", () => {
  const { index, indexing, indexStep } = createCatalog();
  index.stage("ignored before a beginning");
  assert.equal(indexing.value, null);
  index.begin("Opening Data.p4k", "Reading…");
  const run = indexing.value.run;
  index.step({ step: "scan", done: 1, total: 2 }, "Finding music references");
  assert.deepEqual(indexing.value, { heading: "Opening Data.p4k", stage: "Finding music references", run });
  assert.deepEqual(indexStep.value, { step: "scan", done: 1, total: 2 });
  index.stage("Loading the published index…");
  assert.equal(indexing.value.stage, "Loading the published index…");
  index.end();
  assert.equal(indexing.value, null);
});
