import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const read = file => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const files = globSync("{src,browser,desktop,extractor,test}/**/*.{ts,tsx,js,css}")
  .map(file => file.split(path.sep).join("/"));
const modules = files.filter(file => file.endsWith(".module.css"));
const owner = file => file.replace(/\.module\.css$/, ".tsx");

test("only a component imports its CSS module, as its last namespace import", () => {
  const imported = [];
  for (const file of files) {
    const code = read(file).replace(/^\s*\/\/.*$/gm, "");
    const cssImports = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|@import\s*(?:url\(\s*)?)["']([^"'\n]+\.css)["']/g;
    for (const [, specifier] of code.matchAll(cssImports)) {
      if (file.endsWith(".ts")) {
        assert.ok(file === "src/ui/app.ts" && specifier === "./styles/index.css",
          `${file} imports CSS outside the page's global entry`);
      }
      if (!specifier.endsWith(".module.css")) continue;
      const sheet = path.posix.join(path.posix.dirname(file), specifier);
      assert.equal(file, owner(sheet), `${file} imports ${sheet}`);
      assert.equal(path.posix.basename(path.posix.dirname(file)), path.posix.basename(file, ".tsx"), file);
      const statement = /^\s*import\s+\*\s+as\s+styles\s+from\s*["']([^"']+)["']\s*;?/m.exec(code);
      assert.equal(statement?.[1], "./" + path.posix.basename(sheet), `${file} needs a namespace import of ${sheet}`);
      const after = code.slice(statement.index + statement[0].length);
      assert.doesNotMatch(after, /(?:^|;)\s*import\b(?!\s*[.(])/m, `${file} imports something after its stylesheet`);
      assert.doesNotMatch(code, /\bstyles\s*(?:\?\.)?\s*\[/, `${file} must use styles.name`);
      imported.push(sheet);
    }
  }
  assert.deepEqual(imported.sort(), [...modules].sort(), "each module needs exactly one import");
});

test("module selectors use local camelCase classes referenced by their component", () => {
  const bridges = [];
  for (const file of modules) {
    const view = read(owner(file));
    // Only selector preludes, including native nested rules. Discard the
    // declarations/closing braces before each prelude and quoted attribute values.
    for (const chunk of read(file).split("{").slice(0, -1)) {
      const prelude = chunk.slice(Math.max(chunk.lastIndexOf(";"), chunk.lastIndexOf("}")) + 1).trim();
      if (prelude.startsWith("@")) continue;
      const local = prelude.replace(/:global\([^()]+\)/g, bridge => {
        bridges.push(`${file} ${bridge}`);
        return "";
      }).replace(/\[[^\]]*\]/g, "");
      assert.doesNotMatch(local, /:global\b|#[\w-]+/, `${file}: ${prelude}`);
      for (const [, name] of local.matchAll(/\.([\w-]+)/g)) {
        assert.match(name, /^[a-z][a-zA-Z0-9]*$/, `${file}: .${name}`);
        assert.match(view, new RegExp(`\\bstyles\\.${name}\\b`), `${file}: unused .${name}`);
      }
    }
  }
  const log = readFileSync("docs/css-modules-log.md", "utf8");
  const listed = Array.from(log.matchAll(/^- `([^\n`]+\.module\.css)` `(:global\([^\n`]+\))`/gm),
    ([, file, bridge]) => `${file} ${bridge}`);
  assert.deepEqual([...new Set(bridges)].sort(), listed.sort(), "update the migration log's global bridges");
});

test("colour literals live in tokens.css", { skip: "enabled when the palette moves in phase 8" }, () => {
  for (const file of files.filter(file => file.endsWith(".css") && file !== "src/ui/styles/tokens.css")) {
    const values = Array.from(read(file).matchAll(/(?:^|[;{])\s*[\w-]+\s*:\s*([^;{}]+)/gm), match => match[1])
      .join("\n").replace(/url\([^)]*\)|"[^"]*"|'[^']*'/g, "");
    assert.doesNotMatch(values, /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch)|color)\(/i, file);
  }
});
