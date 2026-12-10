import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { buildRenderer, rendererSource } from "../../../browser/build-renderer.ts";
import { RENDERER_DIR, RENDERER_FILES, RENDERER_SCRIPTS } from "../../../desktop/renderer-files.ts";
import { APP_ORIGIN, resolveAppRequest } from "../../../desktop/app-routes.ts";
import { resolveServerRequest } from "../../../server-routes.ts";
import { APP_CSP, WORKER_CSP } from "../../../desktop/http-policy.ts";

async function filesUnder(dir, base = dir) {
  const found = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...await filesUnder(file, base));
    else found.push(path.relative(base, file).split(path.sep).join("/"));
  }
  return found.sort();
}

test("the renderer build writes exactly the files the hosts serve, each routable on both", async (t) => {
  const out = await fs.mkdtemp(path.join(os.tmpdir(), "sc-renderer-"));
  t.after(() => fs.rm(out, { recursive: true, force: true }));
  await buildRenderer(out);
  assert.deepEqual(await filesUnder(out), [...RENDERER_FILES].sort());
  const root = path.resolve("/app");
  for (const file of RENDERER_FILES) {
    const app = resolveAppRequest(APP_ORIGIN + "/" + file, root);
    assert.equal(app.kind, "renderer", file);
    assert.equal(app.target, path.join(root, RENDERER_DIR, file));
    // The two workers that run WebAssembly get the worker policy, by name.
    assert.equal(app.csp, ["wem-worker.js", "encode-worker.js"].includes(file) ? WORKER_CSP : APP_CSP, file);
    assert.deepEqual(resolveServerRequest({ host: "127.0.0.1", method: "GET", url: "/" + file }, { root, catalog: "/c" }),
      { kind: "renderer", name: file });
  }
  // Bundled: the page imports nothing at run time but the web build's song routes.
  const page = await fs.readFile(path.join(out, "app.js"), "utf8");
  assert.doesNotMatch(page, /from\s*"\.\//);
  assert.doesNotMatch(page, /import\("\.\//);
  for (const worker of ["wem-worker.js", "encode-worker.js"])
    assert.doesNotMatch(await fs.readFile(path.join(out, worker), "utf8"), /^\s*(?:import|export)\b/m, worker);
});

test("built from source, the renderer answers its files and nothing else", async (t) => {
  const source = await rendererSource();
  t.after(() => source.dispose());
  for (const name of Object.keys(RENDERER_SCRIPTS))
    assert.ok((await source.file(name))?.length > 1000, name);
  assert.match(Buffer.from(await source.file("style.css")).toString(), /:root\s*\{/);
  assert.equal(await source.file("app.css"), null);
  assert.match(Buffer.from(await source.file("index.html")).toString(), /<script type="module" src="\/app\.js">/);
  assert.equal(await source.file("app.ts"), null);
  assert.equal(await source.file("../package.json"), null);
});

test("the packaged app ships every file its main process loads", async () => {
  const { build: { files } } = JSON.parse(await fs.readFile("package.json", "utf8"));
  const shipped = (file) => files.some((pattern) =>
    pattern.endsWith("/**/*") ? file.startsWith(pattern.slice(0, -4)) : pattern.endsWith("/*") ? path.posix.dirname(file) === pattern.slice(0, -2) : file === pattern);
  const { metafile } = await build({
    entryPoints: ["desktop/main.ts", "desktop/index-worker.ts", "extractor/audio-worker.ts"],
    bundle: true, write: false, platform: "node", format: "esm", packages: "external", outdir: "/out",
    metafile: true, logLevel: "silent",
    plugins: [{
      name: "development-only",
      setup(builder) {
        // Loaded only by an app run from a checkout (desktop/main.ts).
        builder.onResolve({ filter: /\/build-renderer\.ts$/ }, (args) => ({ path: args.path, external: true }));
      },
    }],
  });
  const loaded = Object.keys(metafile.inputs);
  assert.ok(loaded.length > 20);
  for (const file of loaded) assert.ok(shipped(file), file + " is loaded by the main process but not in build.files");
  assert.ok(files.includes(RENDERER_DIR + "/**/*"));
});
