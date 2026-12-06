const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  session,
  net,
} = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { identify, selectInstall } = require("./install.cjs");
const { entryDigest } = require("./entry-digest.cjs");
const { createAudioService } = require("./audio-service.cjs");
const audioService = createAudioService();
const { Worker } = require("node:worker_threads");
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
  indexing = null;
function handle(name, fn) {
  ipcMain.handle(name, (event, ...args) => {
    if (
      !window ||
      window.isDestroyed() ||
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
function localEntries(key) {
  return entryDigest(path.join(app.getPath("userData"), "recording-indexes"), key);
}
handle("install", async (choose) => {
  if (indexing) throw Error("Indexing is already running.");
  const next = await selectInstall(settings(), choose, async () => {
    const result = await dialog.showOpenDialog(window, {
      title: "Choose the folder containing Data.p4k",
      properties: ["openDirectory"],
    });
    return result.canceled ? null : result.filePaths[0];
  });
  if (!next) return null;
  if (indexing) throw Error("Indexing is already running.");
  install = next;
  audioService.select(next);
  return {
    key: next.key,
    build: next.build,
    channel: next.channel,
    folder: next.folder,
  };
});
handle("index", async (key) => {
  const target = install;
  if (indexing || key !== target?.key) throw Error("Invalid index request");
  let finish;
  const job = (indexing = {
    worker: null,
    cancelled: false,
    finished: new Promise((resolve) => (finish = resolve)),
  });
  try {
    const catalog = await new Promise((resolve, reject) => {
      job.worker = new Worker(path.join(__dirname, "index-worker.js"), {
        workerData: target.folder,
      });
      job.worker.on("message", ({ progress, catalog }) => {
        if (catalog) resolve(catalog);
        else if (!window.isDestroyed())
          window.webContents.send("progress", progress);
      });
      job.worker.once("error", reject);
      job.worker.once("exit", (code) =>
        reject(
          Error("Indexer exited before returning a catalog (" + code + ")"),
        ),
      );
    });
    if ((await identify(target.folder)).key !== key)
      throw Error("The game updated while indexing. Reopen the player.");
    if (job.cancelled) throw Error("Indexing was cancelled.");
    await localEntries(key).record(catalog.entries);
    return catalog;
  } finally {
    await job.worker?.terminate();
    indexing = null;
    finish();
  }
});
handle("mount", async (key, map) => {
  if (key === null) {
    // The renderer sends this only on startup, so a running index belongs to
    // a page that reloaded and can no longer receive its catalog.
    if (indexing) {
      indexing.cancelled = true;
      indexing.worker?.terminate();
      await indexing.finished;
    }
    install = null;
    audioService.select(null);
    return true;
  }
  if (key !== install?.key) throw Error("Archive changed");
  if (!(await localEntries(key).matches(map))) return false;
  if (key !== install?.key) throw Error("Archive changed");
  audioService.mount(map);
  return true;
});
app.whenReady().then(() => {
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  protocol.handle("scmusic", async (req) => {
    try {
      const u = new URL(req.url);
      if (u.host !== "player") return new Response(null, { status: 404 });
      if (u.pathname.startsWith("/data/"))
        return await audioService.audio(req, u.pathname.slice(6));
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
      await fs.access(target);
      const resource = await net.fetch(pathToFileURL(target).href);
      const headers = new Headers(resource.headers);
      headers.set("Content-Security-Policy", file === "encode-worker.js"
        ? "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'"
        : "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self'; media-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      return new Response(resource.body, { status: resource.status, headers });
    } catch (e) {
      if (e.code === "ENOENT" || e.code === "ENOTDIR")
        return new Response(null, { status: 404 });
      console.error(e);
      return new Response(null, { status: 500 });
    }
  });
  window = new BrowserWindow({
    icon: path.join(__dirname, process.platform === "win32" ? "icon.ico" : "icon.png"),
    width: 1240,
    height: 840,
    ...(process.platform === "win32" && {
      minWidth: 560,
      titleBarStyle: "hidden",
      titleBarOverlay: { color: "#0d1d29", symbolColor: "#e8f3fa", height: 40 },
    }),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (process.platform === "win32") window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(origin + "/")) event.preventDefault();
  });
  window.loadURL(origin + "/");
});
app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  indexing?.worker?.terminate();
  audioService.close();
});
