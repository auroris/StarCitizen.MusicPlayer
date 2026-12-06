import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";

const cache = fileURLToPath(new URL("../.extract-tools/", import.meta.url));
const folder = path.join(cache, "vgm-wasm-r2168");
const decoder = path.join(folder, "vgmstream-cli.wasm");
let pending;
async function prepare() {
  try {
    await fs.access(decoder);
    return folder;
  } catch {}
  const response = await fetch(
    "https://github.com/vgmstream/vgmstream/releases/download/r2168/vgmstream-wasm.zip",
  );
  if (!response.ok)
    throw Error("Could not download the audio decoder: " + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (
    createHash("sha256").update(bytes).digest("hex") !==
    "93dad8bcedcd5bbad040128b84812ddb5afa1493751252823fb9aa7e1e268ef9"
  )
    throw Error("Audio decoder checksum mismatch");
  await fs.mkdir(cache, { recursive: true });
  const tmp = await fs.mkdtemp(path.join(cache, "vgm-"));
  try {
    for (const [name, data] of Object.entries(unzipSync(bytes))) {
      if (!["vgmstream-cli.js", "vgmstream-cli.wasm"].includes(name)) continue;
      await fs.writeFile(path.join(tmp, name), data);
    }
    await Promise.all(
      ["vgmstream-cli.js", "vgmstream-cli.wasm"].map((name) =>
        fs.access(path.join(tmp, name)),
      ),
    );
    try {
      await fs.rename(tmp, folder);
    } catch (e) {
      await fs.access(decoder).catch(() => {
        throw e;
      });
    }
    return folder;
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
export function ensureDecoder() {
  return (pending ??= prepare().catch((e) => {
    pending = null;
    throw e;
  }));
}
