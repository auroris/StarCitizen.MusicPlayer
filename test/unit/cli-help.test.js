import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

function run(cwd, script, ...args) {
  const entry = fileURLToPath(new URL("../../" + script, import.meta.url));
  return spawnSync(process.execPath, [entry, ...args], { cwd, encoding: "utf8" });
}

test("help exits before writing a decoder, starting a build or running a tool", t => {
  const cwd = mkdtempSync(path.join(tmpdir(), "sc-help-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const [command, ...args] of [
    ["extract", "extractor/run.ts", "--help"],
    ["extract:setup", "extractor/run.ts", "--setup", "--help"],
    ["build:decoder", "browser/bundle-decoder.ts", "-h"],
    ["build", "browser/build.js", "--help"],
    ["test:browser", "cli/tool.ts", "playwright", "test", "--help"],
    ["release:windows", "cli/tool.ts", "electron-builder", "--win", "--help"],
  ]) {
    const { status, stdout, stderr } = run(cwd, ...args);
    assert.equal(status, 0, stderr);
    assert.ok(stdout.includes("npm run " + command + " -- --help"), stdout);
    assert.deepEqual(readdirSync(cwd), []);
  }
});

test("invalid arguments show the problem and a usable npm command without a stack trace", t => {
  const cwd = mkdtempSync(path.join(tmpdir(), "sc-help-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const [message, example, ...args] of [
    [/--install must specify/, "extract -- --install", "extractor/run.ts"],
    // npm consumes --install if the caller omits the standalone --.
    [/Unexpected argument/, "extract -- --install", "extractor/run.ts", "Star Citizen/LIVE"],
    [/--output must specify/, "extract -- --install", "extractor/run.ts", "--install", "LIVE"],
    [/--output already exists/, "extract -- --install", "extractor/run.ts", "--install", "LIVE", "--output", "."],
    [/Expected Data\.p4k/, "extract -- --install", "extractor/run.ts", "--install", "LIVE", "--output", "new"],
    [/--origin/, "build:catalog -- --catalog", "browser/build-catalog.ts", "--catalog", "out", "--origin", "bad"],
    [/Expected catalog\.json/, "build:catalog -- --catalog", "browser/build-catalog.ts", "--catalog", "out", "--origin", "https://example.com"],
    [/site folder/, "build:decoder -- renderer", "browser/bundle-decoder.ts"],
    [/--shots/, "smoke -- --shots", "test/smoke/desktop.js", "--shots"],
  ]) {
    const { status, stderr } = run(cwd, ...args);
    assert.equal(status, 1, args.join(" "));
    assert.match(stderr.split("\n")[0], message);
    assert.ok(stderr.includes("npm run " + example), stderr);
    assert.doesNotMatch(stderr, /\n\s+at /);
  }
});
