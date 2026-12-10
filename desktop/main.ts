import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  screen,
  session,
  net,
} from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { identify, selectInstall, fingerprint } from "./install.ts";
import { entryDigest } from "./entry-digest.ts";
import { createAudioService } from "./audio-service.ts";
import { createInstallService, musicCheck } from "./install-service.ts";
import { loadWindowState, saveWindowState } from "./window-state.ts";
import { Worker } from "node:worker_threads";
import { pathToFileURL } from "node:url";
import { NOSNIFF } from "./http-policy.ts";
import {
  APP_ORIGIN,
  resolveAppRequest,
  statusForError,
  isAppUrl,
  isAppFrame,
} from "./app-routes.ts";

import type { RendererSource } from "../browser/build-renderer.ts";

const audioService = createAudioService();
const root = path.resolve(import.meta.dirname, ".."),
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
let window: BrowserWindow;
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
}
function handle<Args extends unknown[]>(name: string, fn: (...args: Args) => unknown) {
  ipcMain.handle(name, (event, ...args: Args) => {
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
function localEntries(key: string) {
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
    new Worker(path.join(import.meta.dirname, "index-worker.ts"), { workerData: folder }),
  localEntries,
  audioService,
  onProgress(progress) {
    if (window && !window.isDestroyed()) window.webContents.send("progress", progress);
  },
  checkMusic: musicCheck({
    localEntries,
    fingerprint,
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
  // Packaged, the app serves the renderer build it ships (renderer/). Run
  // from a checkout, it builds the renderer from source in memory, again for
  // each page load (browser/build-renderer.ts), so a reload shows an edit.
  const renderer: RendererSource | null = app.isPackaged
    ? null
    : await (await import("../browser/build-renderer.ts")).rendererSource({ root });
  if (renderer) app.once("before-quit", () => void renderer.dispose());
  protocol.handle("scmusic", async (req) => {
    try {
      const route = resolveAppRequest(req.url, root);
      if (route.status !== undefined) return new Response(null, { status: route.status });
      if (route.kind === "audio") return await audioService.audio(req, route.name, route.piece);
      if (route.kind === "renderer" && renderer) {
        const bytes = await renderer.file(route.file);
        if (!bytes) return new Response(null, { status: 404 });
        return new Response(bytes as Uint8Array<ArrayBuffer>, { headers: {
          "Content-Type": route.contentType, "Content-Security-Policy": route.csp, ...NOSNIFF,
        } });
      }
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
    icon: path.join(import.meta.dirname, process.platform === "win32" ? "icon.ico" : "icon.png"),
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
      preload: path.join(import.meta.dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  let saveTimer: ReturnType<typeof setTimeout>;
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
    if ((error as NodeJS.ErrnoException).code !== "ERR_ABORTED" && (error as NodeJS.ErrnoException).errno !== -3) throw error;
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
