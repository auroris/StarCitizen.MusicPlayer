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
