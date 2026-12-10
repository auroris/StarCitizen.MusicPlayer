const { contextBridge, ipcRenderer } = require("electron");
if (process.platform === "win32") {
  window.addEventListener("DOMContentLoaded", () => {
    document.documentElement.setAttribute("data-windows-titlebar", "");
  });
}
contextBridge.exposeInMainWorld("desktopMusic", {
  install: (choose) => ipcRenderer.invoke("install", choose),
  index: (key) => ipcRenderer.invoke("index", key),
  mount: (key, entries) => ipcRenderer.invoke("mount", key, entries),
  progress: (callback) => {
    const listener = (_, step) => callback(step);
    ipcRenderer.on("progress", listener);
    return () => ipcRenderer.removeListener("progress", listener);
  },
});
