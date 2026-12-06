const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  net,
} = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { spawn, spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");

const root = path.resolve(__dirname, ".."),
  origin = "scmusic://player";
protocol.registerSchemesAsPrivileged([
  {
    scheme: "scmusic",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      allowServiceWorkers: false,
      codeCache: true,
    },
  },
]);
let window,
  install,
  entries,
  indexing = false;
const scratch = new Set();
const children = new Set(),
  pending = new Map(),
  cache = new Map();
let cachedBytes = 0;
function run(command, args, progress) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.add(child);
    let tail = "";
    child.stderr.on("data", (chunk) => {
      tail = (tail + chunk).slice(-1800);
    });
    child.stdout.on("data", (chunk) => {
      for (const line of String(chunk).split(/\r?\n/))
        if (line.startsWith("Extracting:")) progress?.(line.slice(11));
    });
    child.on("error", reject);
    child.on("close", (code) => {
      children.delete(child);
      code === 0
        ? resolve()
        : reject(Error(tail || command + " exited with " + code));
    });
  });
}
// The running client can touch Data.p4k without changing its directory.
async function directoryHash(file, size) {
  const f = await fs.open(file, "r");
  try {
    const tail = Buffer.alloc(Math.min(65536 + 128, size));
    await f.read(tail, 0, tail.length, size - tail.length);
    const end = tail.lastIndexOf(Buffer.from([80, 75, 5, 6]));
    if (end < 20 || tail.readUInt32LE(end - 20) !== 0x07064b50)
      throw Error("Unsupported game archive directory");
    const zip64 = Buffer.alloc(56);
    await f.read(zip64, 0, 56, Number(tail.readBigUInt64LE(end - 12)));
    if (zip64.readUInt32LE(0) !== 0x06064b50)
      throw Error("Invalid ZIP64 directory");
    const length = Number(zip64.readBigUInt64LE(40)),
      start = Number(zip64.readBigUInt64LE(48));
    if (!length || start + length > size)
      throw Error("Invalid archive directory bounds");
    const hash = crypto.createHash("sha256");
    for await (const chunk of f.createReadStream({
      start,
      end: start + length - 1,
      highWaterMark: 4 * 1024 * 1024,
      autoClose: false,
    }))
      hash.update(chunk);
    return hash.digest("hex");
  } finally {
    await f.close();
  }
}
async function identify(dir) {
  const channel = path.basename(dir).toUpperCase();
  let folder = dir;
  if (!["LIVE", "PTU"].includes(channel)) {
    folder = path.join(dir, "PTU");
    try {
      await fs.access(path.join(folder, "Data.p4k"));
    } catch {
      folder = path.join(dir, "LIVE");
    }
  }
  const archive = path.join(folder, "Data.p4k");
  const [stat, manifest] = await Promise.all([
    fs.stat(archive),
    fs.readFile(path.join(folder, "build_manifest.id"), "utf8"),
  ]);
  const data = JSON.parse(manifest).Data;
  return {
    folder,
    channel: path.basename(folder).toUpperCase(),
    archive,
    size: stat.size,
    mtime: stat.mtimeMs,
    build: data.Version,
    key: JSON.stringify([
      1,
      path.resolve(folder),
      data.BuildId,
      stat.size,
      await directoryHash(archive, stat.size),
    ]),
  };
}
function handle(name, fn) {
  ipcMain.handle(name, (event, ...args) => {
    if (
      event.senderFrame !== window.webContents.mainFrame ||
      !event.senderFrame.url.startsWith(origin + "/")
    )
      throw Error("Invalid app frame");
    return fn(...args);
  });
}
function settings() {
  return path.join(app.getPath("userData"), "install.json");
}
handle("install", async (choose) => {
  if (indexing) throw Error("Indexing is already running.");
  let dir;
  if (choose) {
    const result = await dialog.showOpenDialog(window, {
      title: "Choose StarCitizen, LIVE or PTU",
      properties: ["openDirectory"],
    });
    if (result.canceled) return null;
    dir = result.filePaths[0];
  } else {
    try {
      dir = JSON.parse(await fs.readFile(settings(), "utf8"));
    } catch {
      dir = path.join(
        process.env.ProgramFiles || String.raw`C:\Program Files`,
        "Roberts Space Industries",
        "StarCitizen",
      );
      try {
        await fs.access(dir);
      } catch {
        const alternate = String.raw`D:\Star Citizen\StarCitizen`;
        try {
          await fs.access(alternate);
          dir = alternate;
        } catch {}
      }
    }
  }
  const next = await identify(dir);
  if (choose) await fs.writeFile(settings(), JSON.stringify(dir));
  install = next;
  entries = null;
  cache.clear();
  cachedBytes = 0;
  return {
    key: next.key,
    build: next.build,
    channel: next.channel,
    folder: next.folder,
  };
});
handle("index", async (key) => {
  if (indexing || key !== install?.key) throw Error("Invalid index request");
  indexing = true;
  let tmp;
  try {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "scmusic-index-"));
    scratch.add(tmp);
    const dest = path.join(tmp, "index.json");
    await run(
      "python",
      [
        "-u",
        path.join(root, "extractor/run.py"),
        "--index-only",
        "--install",
        install.folder,
        "--output",
        dest,
      ],
      (step) => {
        if (!window.isDestroyed())
          window.webContents.send("progress", step.trim());
      },
    );
    if ((await identify(install.folder)).key !== key)
      throw Error("The game updated while indexing. Reopen the player.");
    return JSON.parse(await fs.readFile(dest, "utf8"));
  } finally {
    indexing = false;
    if (tmp) {
      await fs.rm(tmp, { recursive: true, force: true });
      scratch.delete(tmp);
    }
  }
});
handle("mount", (key, map) => {
  if (key !== install?.key) throw Error("Archive changed");
  entries = new Map(Object.entries(map));
  return true;
});
async function decode(name, entry, source) {
  const f = await fs.open(source.archive, "r");
  let bytes;
  try {
    if (
      !Number.isSafeInteger(entry.offset) ||
      !Number.isSafeInteger(entry.packed) ||
      entry.offset < 0 ||
      entry.packed <= 0 ||
      entry.offset + entry.packed > source.size
    )
      throw Error("Invalid archive offset");
    bytes = Buffer.alloc(entry.packed);
    let n = 0;
    while (n < bytes.length) {
      const r = await f.read(bytes, n, bytes.length - n, entry.offset + n);
      if (!r.bytesRead) throw Error("Incomplete archive");
      n += r.bytesRead;
    }
  } finally {
    await f.close();
  }
  if (entry.encrypted) {
    const aes = crypto.createDecipheriv(
      "aes-128-cbc",
      Buffer.from("5e7a2002302eeb1a3bb617c30fde1e47", "hex"),
      Buffer.alloc(16),
    );
    aes.setAutoPadding(false);
    bytes = Buffer.concat([aes.update(bytes), aes.final()]);
  }
  if (entry.method === 100) bytes = zlib.zstdDecompressSync(bytes);
  else if (entry.method !== 0) throw Error("Unsupported archive compression");
  if (entry.start !== undefined)
    bytes = bytes.subarray(entry.start, entry.start + entry.length);
  else bytes = bytes.subarray(0, entry.size);
  if (name.endsWith(".ogg")) return bytes;
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "scmusic-play-"));
  scratch.add(tmp);
  try {
    const wem = path.join(tmp, "source.wem"),
      wav = path.join(tmp, "source.wav");
    await fs.writeFile(wem, bytes);
    await run(path.join(root, ".extract-tools/vgm/vgmstream-cli.exe"), [
      "-i",
      "-o",
      wav,
      wem,
    ]);
    return await fs.readFile(wav);
  } finally {
    if (tmp) {
      await fs.rm(tmp, { recursive: true, force: true });
      scratch.delete(tmp);
    }
  }
}
async function audio(req, name) {
  const entry = entries?.get(name);
  if (!entry) return new Response(null, { status: 404 });
  const source = install;
  const stat = await fs.stat(source.archive);
  if (stat.size !== source.size || stat.mtimeMs !== source.mtime) {
    const latest = await identify(source.folder);
    if (latest.key !== source.key)
      throw Error("Install changed. Reopen the player to rebuild the index.");
    source.mtime = latest.mtime;
  }
  const key = source.key + name;
  let bytes = cache.get(key);
  if (!bytes) {
    if (!pending.has(key))
      pending.set(
        key,
        decode(name, entry, source).finally(() => pending.delete(key)),
      );
    bytes = await pending.get(key);
    if (source === install && !cache.has(key)) {
      while (cachedBytes + bytes.length > 300 * 1024 * 1024 && cache.size) {
        const k = cache.keys().next().value;
        cachedBytes -= cache.get(k).length;
        cache.delete(k);
      }
      if (bytes.length <= 300 * 1024 * 1024) {
        cache.set(key, bytes);
        cachedBytes += bytes.length;
      }
    }
  }
  const headers = {
    "Content-Type": name.endsWith(".ogg") ? "audio/ogg" : "audio/wav",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
  };
  const range = req.headers.get("range");
  let start = 0,
    end = bytes.length - 1;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || !(m[1] || m[2])) return new Response(null, { status: 416 });
    start = m[1] ? +m[1] : Math.max(0, bytes.length - Number(m[2]));
    if (m[1] && m[2]) end = Math.min(end, +m[2]);
    if (start > end)
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": "bytes */" + bytes.length },
      });
    headers["Content-Range"] = `bytes ${start}-${end}/${bytes.length}`;
  }
  headers["Content-Length"] = String(end - start + 1);
  return new Response(
    req.method === "HEAD" ? null : bytes.subarray(start, end + 1),
    { status: range ? 206 : 200, headers },
  );
}
app.whenReady().then(() => {
  protocol.handle("scmusic", async (req) => {
    try {
      const u = new URL(req.url);
      if (u.host !== "player") return new Response(null, { status: 404 });
      if (u.pathname.startsWith("/data/"))
        return await audio(req, u.pathname.slice(6));
      const file = u.pathname.slice(1) || "index.html";
      if (
        !/^(?:[\w-]+\.(?:html|js|css)|encoder\/ffmpeg-core\.(?:wasm|js))$/.test(
          file,
        )
      )
        return new Response(null, { status: 404 });
      const target = file.startsWith("encoder/")
        ? path.join(
            root,
            "node_modules/@ffmpeg/core/dist/umd",
            path.basename(file),
          )
        : path.join(root, "public", file);
      return net.fetch(pathToFileURL(target).href);
    } catch (e) {
      return new Response(e.message, { status: 500 });
    }
  });
  window = new BrowserWindow({
    width: 1240,
    height: 840,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(origin + "/")) event.preventDefault();
  });
  window.loadURL(origin + "/");
});
app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  for (const child of children)
    if (child.pid)
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
      });
  for (const dir of scratch)
    require("node:fs").rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: 3,
    });
});
