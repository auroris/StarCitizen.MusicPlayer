import { cp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { transform } from "esbuild";

export async function copySiteScript(source, destination) {
  const { code } = await transform(await readFile(source, "utf8"), {
    sourcefile: source, minify: true,
  });
  await writeFile(destination, code);
}

export async function copySiteAssets(out) {
  await cp("public", out, { recursive: true, async filter(source, destination) {
    if (["data", "encoder", "decoder"].includes(path.relative("public", source))) return false;
    if (!source.endsWith(".js")) return true;
    await copySiteScript(source, destination);
    return false;
  } });
}
