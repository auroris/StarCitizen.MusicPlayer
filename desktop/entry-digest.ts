import { atomicWrite } from "./atomic-write.ts";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

// Only the main process records a digest, using the local index worker's result.
// Beside it, `music`: the fingerprint of the music where the index says it is
// and the archive's modification time when it was last checked
// (install-service.ts musicCheck).
function entryDigest(directory: string, key: string) {
  const file = path.join(directory, hash(key));
  const checked = file + ".music";
  return {
    async music() {
      try {
        const value = JSON.parse(await fs.readFile(checked, "utf8"));
        return typeof value?.music === "string" && /^[0-9a-f]{64}$/.test(value.music) && Number.isFinite(value.mtime) ? value : null;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return null;
        throw error;
      }
    },
    async recordMusic(value: { music: string; mtime: number }) {
      await atomicWrite(checked, JSON.stringify(value));
    },
    // The install's index is no longer trusted: the next mount fails, and the
    // renderer indexes anew.
    async forget() {
      await Promise.all([file, checked].map((f) => fs.rm(f, { force: true })));
    },
    async record(entries: Record<string, unknown>) {
      await atomicWrite(file, hash(JSON.stringify(entries)));
    },
    async matches(entries: Record<string, unknown>) {
      try {
        return (await fs.readFile(file, "utf8")) === hash(JSON.stringify(entries));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw error;
      }
    },
  };
}

export { entryDigest };
