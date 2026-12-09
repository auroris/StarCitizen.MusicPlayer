import { cp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { transform } from "esbuild";
import { buildRendererScripts } from "./build-renderer.ts";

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
  // The renderer's scripts (build-renderer.ts): the page, which imports song
  // routes from the separately generated song pages, and its workers.
  // The exported-catalog site: song pages, and the compressed encoder.
  await buildRendererScripts(out, { songSite: true });
}
