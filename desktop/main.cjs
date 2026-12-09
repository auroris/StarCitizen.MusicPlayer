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
const { identify, selectInstall, directoryHash } = require("./install.cjs");
const { entryDigest } = require("./entry-digest.cjs");
const { createAudioService } = require("./audio-service.cjs");
const { createInstallService, directoryCheck } = require("./install-service.cjs");
const { loadWindowState, saveWindowState } = require("./window-state.cjs");
const audioService = createAudioService();
const { Worker } = require("node:worker_threads");
const { pathToFileURL } = require("node:url");
const { NOSNIFF } = require("./http-policy.cjs");
const {
  APP_ORIGIN,
  resolveAppRequest,
  statusForError,
  isAppUrl,
  isAppFrame,
} = require("./app-routes.cjs");

const root = path.resolve(__dirname, ".."),
  origin = APP_ORIGIN;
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
    if (!isAppFrame(window, event.senderFrame, origin)) throw Error("Invalid app frame");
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
  checkDirectory: directoryCheck({
    localEntries,
    directoryHash,
    onMismatch() {
      if (window && !window.isDestroyed())
        dialog.showMessageBox(window, {
          type: "warning",
          message: "Data.p4k is not the archive its index was made from.",
          detail: "Restart the player to index it anew.",
        });
    },
  }),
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
      const route = resolveAppRequest(req.url, root);
      if (route.status) return new Response(null, { status: route.status });
      if (route.kind === "audio") return await audioService.audio(req, route.name, route.piece);
      await fs.access(route.target);
      const resource = await net.fetch(pathToFileURL(route.target).href);
      const headers = new Headers(resource.headers);
      headers.set("Content-Type", route.contentType);
      headers.set("Content-Security-Policy", route.csp);
      for (const [name, value] of Object.entries(NOSNIFF)) headers.set(name, value);
      return new Response(resource.body, { status: resource.status, headers });
    } catch (e) {
      const status = statusForError(e);
      if (status === 500) console.error(e);
      return new Response(null, { status });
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
    if (!isAppUrl(url, origin)) event.preventDefault();
  });
  window.webContents.on("will-redirect", (event, url) => {
    if (!isAppUrl(url, origin)) event.preventDefault();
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
