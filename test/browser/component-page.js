// Component pages (docs/preact-refactor-plan.md 8.2): one presentational
// component, mounted with fixture props on a bare page. A spec sits in its
// component's folder beside a `*.page.tsx` fixture, which renders into
// #root and may record what the component calls in `window.calls`. The
// fixture is bundled here with the page's tokens, base and shared control
// styles, and set into the page; no server is involved.
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cssOptions, tsconfigRaw } from "../../browser/build-renderer.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const STYLES = ["tokens.css", "base.css", "elements.css"].map((name) => path.join(root, "src/ui/styles", name));
const bundles = new Map();

async function bundle(fixture) {
  const contents = [...STYLES, fixture].map((file) => `import ${JSON.stringify(file)};`).join("\n");
  const result = await build({
    stdin: { contents, resolveDir: root, loader: "ts" },
    bundle: true, write: false, format: "esm", outdir: path.join(root, "test-results/component-pages"),
    tsconfigRaw, ...cssOptions, logLevel: "error", external: ["./icons/*"],
  });
  const text = (extension) => result.outputFiles.filter((file) => file.path.endsWith(extension)).map((file) => file.text).join("\n");
  return { js: text(".js"), css: text(".css") };
}

// Opens `fixture` (a path, usually new URL("./X.page.tsx", import.meta.url))
// on `page`, once its component is on the page.
/** @param {import("@playwright/test").Page} page @param {URL | string} fixture */
export async function mount(page, fixture) {
  const file = fixture instanceof URL ? fileURLToPath(fixture) : path.resolve(fixture);
  if (!bundles.has(file)) bundles.set(file, bundle(file));
  const { js, css } = await bundles.get(file);
  await page.setContent(`<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${css}</style></head><body><div id="root"></div></body></html>`);
  await page.addScriptTag({ content: js, type: "module" });
  await page.waitForFunction(() => window.mounted === true);
}

// What the fixture recorded, and a fresh start for the next step.
/** @type {(page: import("@playwright/test").Page) => Promise<unknown[][]>} */
export const calls = (page) => page.evaluate(() => window.calls.splice(0));
