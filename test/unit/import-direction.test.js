import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Imports under src/ point one way: ui may import state, the hosts and the
// domain areas; the hosts may import state and the domain areas; state may
// import the domain areas; the domain areas import neither state, hosts nor
// ui (docs/preact-refactor-plan.md, section 4).
const SRC = fileURLToPath(new URL("../../src/", import.meta.url));
const DOMAIN = new Set(["audio", "music-logic", "catalog", "export", "workers"]);
const FORBIDDEN = { hosts: new Set(["ui"]), state: new Set(["ui", "hosts"]) };
for (const area of DOMAIN) FORBIDDEN[area] = new Set(["state", "hosts", "ui"]);

// Every relative specifier a module names: static, type-only, re-exported
// and dynamic imports alike.
const SPECIFIER = /(?:\bfrom|\bimport\s*\(?)\s*["'](\.{1,2}\/[^"']+)["']/g;
const areaOf = (file) => path.relative(SRC, file).split(path.sep)[0];

function* modules(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* modules(full);
    else if (/\.tsx?$/.test(entry.name)) yield full;
  }
}

test("nothing under src/ imports against the direction of the areas", () => {
  const wrong = [];
  for (const file of modules(SRC)) {
    const forbidden = FORBIDDEN[areaOf(file)];
    if (!forbidden) continue;
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(SPECIFIER)) {
      const target = path.resolve(path.dirname(file), specifier);
      if (!target.startsWith(SRC)) continue;
      if (forbidden.has(areaOf(target))) wrong.push(`${path.relative(SRC, file)} imports ${specifier}`);
    }
  }
  assert.deepEqual(wrong, []);
});
