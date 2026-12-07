const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

// Write to a unique sibling and rename it over file, so readers never see a
// partial file. The temporary file is removed whether or not the rename lands.
const tempName = (file) => file + "." + crypto.randomUUID() + ".tmp";

async function atomicWrite(file, data) {
  const tmp = tempName(file);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  try {
    await fs.promises.writeFile(tmp, data);
    await fs.promises.rename(tmp, file);
  } finally {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
  }
}

function atomicWriteSync(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tempName(file);
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch {}
  }
}

module.exports = { atomicWrite, atomicWriteSync };
