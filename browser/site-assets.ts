import { cp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { build, transform } from "esbuild";

export async function copySiteScript(source: string, destination: string) {
  const { code } = await transform(await readFile(source, "utf8"), {
    sourcefile: source, loader: "ts", minify: true, tsconfigRaw: {},
  });
  await writeFile(destination, code);
}

export async function copySiteAssets(out: string) {
  await cp("public", out, { recursive: true, filter(source) {
    return !source.endsWith(".ts") && !["data", "encoder", "decoder"].includes(path.relative("public", source));
  } });
  // The page imports song routes from the separately generated song pages.
  await build({
    entryPoints: ["public/app.ts"],
    outdir: out, bundle: true, format: "esm", minify: true, tsconfigRaw: {}, external: ["/song-routes.js"],
  });
  // The WEM worker loads the shared range reader and decoder on demand.
  // Bundle those imports so they work on a static server serving JavaScript.
  await build({
    entryPoints: ["public/wem-worker.ts"], outfile: path.join(out, "wem-worker.js"),
    bundle: true, format: "iife", minify: true, tsconfigRaw: {},
  });
  await copySiteScript("public/encode-worker.ts", path.join(out, "encode-worker.js"));
}
