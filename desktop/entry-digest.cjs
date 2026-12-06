const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

// Only the main process records a digest, using the local index worker's result.
function entryDigest(directory, key) {
  const file = path.join(directory, hash(key));
  return {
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
