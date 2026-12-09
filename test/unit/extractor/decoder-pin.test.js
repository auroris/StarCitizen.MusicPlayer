import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DECODER_FOLDER, DECODER_VERSION } from "../../../extractor/decoder.ts";

// The desktop package ships the installed decoder by its folder name: a bump
// in extractor/decoder.js alone would ship an app without one.
test("package.json ships the decoder folder extractor/decoder.js installs", () => {
  const { build } = JSON.parse(fs.readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
  const shipped = build.files.filter((pattern) => pattern.startsWith(".extract-tools/"));
  assert.deepEqual(shipped, [".extract-tools/" + DECODER_FOLDER + "/*"]);
  assert.equal(DECODER_FOLDER, "vgm-wasm-" + DECODER_VERSION);
});
