import fs from "node:fs";
import path from "node:path";
export async function writeStaged(dest: string, write: (stage: string) => Promise<void>, { replaceExisting = false } = {}) {
  if (!replaceExisting && fs.existsSync(dest)) throw Error("Choose an unused output path: " + dest);
  const parent = path.dirname(dest);
  fs.mkdirSync(parent, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(parent, ".music-extract-"));
  try {
    const stage = path.join(tmp, "result");
    await write(stage);
    if (!replaceExisting && fs.existsSync(dest))
      throw Error("Destination was created during extraction: " + dest);
    fs.renameSync(stage, dest);
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch (error) {
      console.warn("Could not remove extraction staging directory", tmp, error instanceof Error ? error.message : error);
    }
  }
}
