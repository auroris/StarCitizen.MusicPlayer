import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isEntryPoint } from "../../../extractor/entry-point.ts";

test("a script is its own entry point, also when started through a link", (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sc-entry-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const real = path.join(dir, "real");
  fs.mkdirSync(real);
  const script = path.join(real, "tool.js");
  fs.writeFileSync(script, "");
  fs.writeFileSync(path.join(real, "other.js"), "");
  // Node resolves the link in the module's URL but not in argv[1].
  const linked = path.join(dir, "linked");
  fs.symlinkSync(real, linked, "junction");
  const url = pathToFileURL(script).href;
  assert.equal(isEntryPoint(url, script), true);
  assert.equal(isEntryPoint(url, path.join(linked, "tool.js")), true);
  assert.equal(isEntryPoint(url, path.join(real, "other.js")), false);
  assert.equal(isEntryPoint(url, undefined), false);
  // A script that cannot be resolved is compared as written.
  assert.equal(isEntryPoint(pathToFileURL(path.join(dir, "gone.js")).href, path.join(dir, "gone.js")), true);
});
