import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { lazy } from "./lazy.ts";

const FILES = ["vgmstream-cli.js", "vgmstream-cli.wasm"];
// The pinned vgmstream release and the folder it installs to under
// .extract-tools/. package.json's build.files names that folder too, so the
// desktop app ships it: test/unit/extractor/decoder-pin.test.js keeps the two in step.
export const DECODER_VERSION = "r2168";
export const DECODER_FOLDER = "vgm-wasm-" + DECODER_VERSION;
// The decoder's files as released.
export const DECODER_SHA256: Record<string, string> = {
  "vgmstream-cli.js": "df8602805deb323d0d36e884a3c3994cd0f1626cfb6cdec3fbf0f131bcecd961",
  "vgmstream-cli.wasm": "c74403fb741adf4a14f0cdf6f321100f9245d4455d78ebd80302ff904ae3d67b",
};
const localCache = fileURLToPath(new URL("../.extract-tools/", import.meta.url));
const fallbackCache = path.join(process.env.LOCALAPPDATA || process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "star-citizen-music-player-tools");

async function hasDecoder(dir: string) {
  try {
    await Promise.all(FILES.map((name) => fs.access(path.join(dir, name))));
    return true;
  } catch {
    return false;
  }
}

async function stagingDir() {
  try {
    await fs.mkdir(localCache, { recursive: true });
    return await fs.mkdtemp(path.join(localCache, "vgm-"));
  } catch (e) {
    if (!["EROFS", "EACCES", "EPERM"].includes((e as NodeJS.ErrnoException)?.code ?? "")) throw e;
    await fs.mkdir(fallbackCache, { mode: 0o700, recursive: true });
    return fs.mkdtemp(path.join(fallbackCache, "vgm-"));
  }
}

export async function installedDecoder() {
  for (const base of [localCache, fallbackCache]) {
    const candidate = path.join(base, DECODER_FOLDER);
    if (await hasDecoder(candidate)) return candidate;
  }
}

async function prepare() {
  const installed = await installedDecoder();
  if (installed) return installed;
  const response = await fetch(
    "https://github.com/vgmstream/vgmstream/releases/download/" + DECODER_VERSION + "/vgmstream-wasm.zip",
    { signal: AbortSignal.timeout(60000) },
  );
  if (!response.ok)
    throw Error("Could not download the audio decoder: " + response.status);
  const chunks = [];
  let length = 0;
  if (!response.body) throw Error("Empty audio decoder download");
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > 32 * 1024 * 1024) throw Error("Audio decoder download exceeds the expected size");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks, length);
  if (
    createHash("sha256").update(bytes).digest("hex") !==
    "93dad8bcedcd5bbad040128b84812ddb5afa1493751252823fb9aa7e1e268ef9"
  )
    throw Error("Audio decoder checksum mismatch");
  const tmp = await stagingDir();
  const folder = path.join(path.dirname(tmp), DECODER_FOLDER);
  try {
    for (const [name, data] of Object.entries(unzipSync(bytes))) {
      if (!FILES.includes(name)) continue;
      await fs.writeFile(path.join(tmp, name), data);
    }
    if (!(await hasDecoder(tmp)))
      throw Error("Audio decoder archive is missing required files");
    try {
      await fs.rename(tmp, folder);
    } catch (e) {
      if (!(await hasDecoder(folder))) throw e;
    }
    return folder;
  } finally {
    await fs
      .rm(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
      .catch(() => {});
  }
}

// Downloaded at most once at a time; a failed download is tried again.
export const ensureDecoder = lazy(prepare);

// One of the installed decoder's files, checked against its release.
export async function decoderFile(folder: string, name: string) {
  const bytes = await fs.readFile(path.join(folder, name));
  if (createHash("sha256").update(bytes).digest("hex") !== DECODER_SHA256[name])
    throw Error("Audio decoder checksum mismatch: " + name);
  return bytes;
}

// The decoder as a script for a browser worker. It defines
// createVgmRuntime(module) → { FS, callMain }: a runtime of its own on each
// call, from the compiled vgmstream-cli.wasm. One runtime decodes one
// recording; it does not last through many.
export async function browserRuntime(folder: string) {
  const script = await decoderFile(folder, "vgmstream-cli.js");
  return `function createVgmRuntime(module) {
  var Module = { noInitialRun: true, print() {}, printErr() {},
    instantiateWasm(imports, ready) {
      const instance = new WebAssembly.Instance(module, imports);
      ready(instance, module);
      return instance.exports;
    }
  };
  ${script}
  return { FS, callMain };
}`;
}
