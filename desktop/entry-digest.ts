const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

// Only the main process records a digest, using the local index worker's result.
// Beside it, `music`: the fingerprint of the music where the index says it is
// and the archive's modification time when it was last checked
// (install-service.cjs musicCheck).
function entryDigest(directory, key) {
  const file = path.join(directory, hash(key));
  const checked = file + ".music";
  return {
    async music() {
      try {
        return JSON.parse(await fs.readFile(checked, "utf8"));
      } catch (error) {
        if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
        throw error;
      }
    },
    async recordMusic(value) {
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(checked, JSON.stringify(value));
    },
    // The install's index is no longer trusted: the next mount fails, and the
    // renderer indexes anew.
    async forget() {
      await Promise.all([file, checked].map((f) => fs.rm(f, { force: true })));
    },
    async record(entries) {
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(file, hash(JSON.stringify(entries)));
    },
    async matches(entries) {
      try {
        return (await fs.readFile(file, "utf8")) === hash(JSON.stringify(entries));
      } catch (error) {
        if (error.code === "ENOENT") return false;
        throw error;
      }
    },
  };
}

module.exports = { entryDigest };
