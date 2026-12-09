import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// Write to a unique sibling and rename it over file, so readers never see a
// partial file. The temporary file is removed whether or not the rename lands.
const tempName = (file: string) => file + "." + crypto.randomUUID() + ".tmp";

async function atomicWrite(file: string, data: string) {
  const tmp = tempName(file);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  try {
    await fs.promises.writeFile(tmp, data);
    await fs.promises.rename(tmp, file);
  } finally {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
  }
}

function atomicWriteSync(file: string, data: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tempName(file);
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch {}
  }
}

export { atomicWrite, atomicWriteSync };
