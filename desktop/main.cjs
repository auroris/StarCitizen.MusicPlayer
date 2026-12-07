const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  screen,
  session,
  net,
} = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { identify, selectInstall } = require("./install.cjs");
const { entryDigest } = require("./entry-digest.cjs");
const { createAudioService } = require("./audio-service.cjs");
const { createInstallService } = require("./install-service.cjs");
const { loadWindowState, saveWindowState } = require("./window-state.cjs");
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
let window;
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
}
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
function windowStatePath() {
  return path.join(app.getPath("userData"), "window-state.json");
}
function localEntries(key) {
  return entryDigest(path.join(app.getPath("userData"), "recording-indexes"), key);
}
const installService = createInstallService({
  select: (choose) =>
    selectInstall(settings(), choose, async () => {
      const result = await dialog.showOpenDialog(window, {
        title: "Choose the folder containing Data.p4k",
        properties: ["openDirectory"],
      });
      return result.canceled ? null : result.filePaths[0];
    }),
  identify,
  startWorker: (folder) =>
    new Worker(path.join(__dirname, "index-worker.js"), { workerData: folder }),
  localEntries,
  audioService,
  onProgress(progress) {
    if (window && !window.isDestroyed()) window.webContents.send("progress", progress);
  },
});
handle("install", installService.install);
handle("index", installService.index);
handle("mount", installService.mount);
app.whenReady().then(async () => {
  if (!app.hasSingleInstanceLock()) return;
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  protocol.handle("scmusic", async (req) => {
    try {
      const u = new URL(req.url);
      if (u.host !== "player") return new Response(null, { status: 404 });
      if (u.pathname.startsWith("/data/"))
        return await audioService.audio(req, decodeURIComponent(u.pathname.slice(6)));
      const file = u.pathname.slice(1) || "index.html";
      if (
        file !== "music-engine-defaults.json" &&
        !/^(?:[\w-]+\.(?:html|js|css)|ui\/[\w-]+\.js|encoder\/ffmpeg-core\.(?:wasm|js))$/.test(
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
      const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm" };
      headers.set("Content-Type", mime[path.extname(file)]);
      headers.set("Content-Security-Policy", file === "encode-worker.js"
        ? "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'"
        : "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self'; media-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      return new Response(resource.body, { status: resource.status, headers });
    } catch (e) {
      if (e instanceof URIError) return new Response(null, { status: 400 });
      if (e.code === "ENOENT" || e.code === "ENOTDIR")
        return new Response(null, { status: 404 });
      console.error(e);
      return new Response(null, { status: 500 });
    }
  });
  const savedWindow = await loadWindowState(
    windowStatePath(),
    screen.getAllDisplays(),
  );
  window = new BrowserWindow({
    icon: path.join(__dirname, process.platform === "win32" ? "icon.ico" : "icon.png"),
    backgroundColor: "#0b151d",
    show: false,
    width: savedWindow.width,
    height: savedWindow.height,
    ...(savedWindow.x !== undefined && { x: savedWindow.x, y: savedWindow.y }),
    minWidth: 560,
    minHeight: 400,
    ...(process.platform === "win32" && {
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
  let saveTimer;
  const persistWindow = () => {
    if (!window || window.isDestroyed() || window.isMinimized()) return;
    const maximized = window.isMaximized();
    const bounds = maximized ? window.getNormalBounds() : window.getBounds();
    try { saveWindowState(windowStatePath(), { ...bounds, maximized }); } catch {}
  };
  const schedulePersist = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistWindow, 250);
  };
  window.on("resize", schedulePersist);
  window.on("move", schedulePersist);
  window.on("close", () => {
    clearTimeout(saveTimer);
    persistWindow();
  });
  window.once("ready-to-show", () => {
    if (savedWindow.maximized) window.maximize();
    window.show();
  });
  if (process.platform !== "darwin") window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(origin + "/")) event.preventDefault();
  });
  window.webContents.on("will-redirect", (event, url) => {
    if (!url.startsWith(origin + "/")) event.preventDefault();
  });
  window.webContents.on("will-attach-webview", event => event.preventDefault());
  await window.loadURL(origin + "/").catch(error => {
    if (error.code !== "ERR_ABORTED" && error.errno !== -3) throw error;
  });
}).catch(error => {
  console.error("Could not open the music player", error);
  app.quit();
});
app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  installService.close();
  audioService.close();
});
