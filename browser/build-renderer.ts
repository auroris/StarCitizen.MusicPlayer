// The one renderer build. Every host runs the same bundles of the front end:
// the static web player (build.js, with its own page entry and workers), the
// exported catalog site (build-catalog.ts), the desktop app and the local
// server (desktop/renderer-files.ts lists what they serve). Run from a
// checkout, the desktop app and the local server keep a build in memory and
// make it again for each page load, incrementally (rendererSource).
import { build, context, type BuildOptions, type Plugin } from "esbuild";
import { cp, mkdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { RENDERER_DIR, RENDERER_FILES, RENDERER_SCRIPTS, RENDERER_STATIC } from "../desktop/renderer-files.ts";
import { isEntryPoint } from "../extractor/entry-point.ts";
import { noArgs } from "../cli/help.ts";

// tsconfig.json is for the type checker alone: esbuild would otherwise take
// its "strict" as a reason to add "use strict" to every bundled module. Only
// its JSX settings are given: components are .tsx, rendered by Preact.
export const tsconfigRaw = { compilerOptions: { jsx: "react-jsx", jsxImportSource: "preact" } } as const;

// Component fixtures use the same CSS compiler settings as the hosts.
export const cssOptions = {
  charset: "utf8", supported: { nesting: false }, logOverride: { "import-is-undefined": "error" },
} as const;

export interface PageOptions {
  /** The page's entry module. */
  entry: string;
  /** Where the bundle is written, or named when not written. */
  outfile: string;
  minify?: boolean;
  sourcemap?: BuildOptions["sourcemap"];
  plugins?: Plugin[];
  /** Imports left to the page to resolve: the song routes, unless a plugin gives them. */
  external?: string[];
  absWorkingDir?: string;
}
// The page bundle's options: an ES module of the entry and all it imports.
export function pageOptions({ entry, outfile, minify = true, sourcemap = false, plugins = [], external = ["/song-routes.js"], absWorkingDir }: PageOptions): BuildOptions {
  return {
    entryPoints: [entry], outfile, bundle: true, format: "esm", minify, sourcemap, tsconfigRaw, plugins,
    ...cssOptions, external: [...external, "./icons/*"],
    ...(absWorkingDir && { absWorkingDir }),
  };
}
// A worker's options: a classic script (they load their helpers with
// importScripts) holding everything the worker imports.
export function workerOptions({ entry, outfile, minify = true, sourcemap = false, absWorkingDir }: Omit<PageOptions, "plugins" | "external">): BuildOptions {
  return {
    entryPoints: [entry], outfile, bundle: true, format: "iife", minify, sourcemap, tsconfigRaw,
    ...(absWorkingDir && { absWorkingDir }),
  };
}

// The renderer's bundles' options, for `root` (the checkout), written under
// `out` unless `write` is false.
// `songSite`: the page is the exported-catalog site (build-catalog.ts), with
// song pages and the compressed encoder (src/hosts/server.ts).
function scriptOptions(root: string, out: string, { minify = true, sourcemap = false as BuildOptions["sourcemap"], songSite = false } = {}) {
  return Object.entries(RENDERER_SCRIPTS).map(([name, entry]) => {
    const options = { entry, outfile: path.join(out, name), minify, sourcemap, absWorkingDir: root };
    return name === "app.js" ? { ...pageOptions(options), define: { SONG_SITE: String(songSite) } }
      : workerOptions(options);
  });
}

// Writes the renderer's bundles into `out`, minified.
export async function buildRendererScripts(out: string, { root = process.cwd(), songSite = false } = {}) {
  out = path.resolve(root, out);
  await Promise.all(scriptOptions(root, out, { songSite }).map((options) => build({ ...options, logLevel: "error" })));
  await rename(path.join(out, "app.css"), path.join(out, "style.css"));
}

// Writes the renderer into `out` (RENDERER_DIR for the packaged app),
// emptied first: the bundles minified, the static files copied.
export async function buildRenderer(out: string, { root = process.cwd() } = {}) {
  out = path.resolve(root, out);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await buildRendererScripts(out, { root });
  for (const name of RENDERER_STATIC)
    await cp(path.join(root, "public", name), path.join(out, name), { recursive: true });
}

// The renderer built from source in memory, for a host run from a checkout:
// `file(name)` answers the bytes of one of RENDERER_FILES, or null where the
// checkout lacks it. Asking for index.html, as each page load does, builds
// the scripts again first (incrementally: tens of milliseconds), so an edit
// shows on reload. The scripts carry inline source maps and are not minified.
export async function rendererSource({ root = process.cwd() } = {}) {
  const contexts = await Promise.all(
    scriptOptions(root, root, { minify: false, sourcemap: "inline" }).map((options) =>
      context({ ...options, write: false, logLevel: "error" })),
  );
  let bundles = new Map<string, Uint8Array>();
  async function rebuild() {
    const results = await Promise.all(contexts.map((c) => c.rebuild()));
    bundles = new Map(results.flatMap(result => result.outputFiles!.map(file => {
      const name = path.basename(file.path);
      return [name === "app.css" ? "style.css" : name, file.contents] as const;
    })));
  }
  let ready = rebuild();
  return {
    async file(name: string): Promise<Uint8Array | null> {
      if (name === "index.html") ready = ready.catch(() => {}).then(rebuild);
      if (!RENDERER_FILES.includes(name)) return null;
      if (!RENDERER_STATIC.includes(name)) {
        await ready;
        return bundles.get(name) ?? null;
      }
      try {
        return await readFile(path.join(root, "public", name));
      } catch {
        return null;
      }
    },
    dispose: () => Promise.all(contexts.map((c) => c.dispose())),
  };
}
export type RendererSource = Awaited<ReturnType<typeof rendererSource>>;

// node browser/build-renderer.ts writes RENDERER_DIR, as the release scripts
// do before packing the desktop app.
if (isEntryPoint(import.meta.url)) {
  noArgs("build:renderer");
  await buildRenderer(RENDERER_DIR);
}
