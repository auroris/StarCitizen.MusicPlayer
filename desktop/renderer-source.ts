import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

// HTML and classic workers use .js URLs. ES modules import their .ts dependencies directly.
export const rendererSource = (name: string) => name.replace(/\.js$/i, ".ts");

export async function rendererScript(file: string) {
  return stripTypeScriptTypes(await readFile(file, "utf8"));
}
