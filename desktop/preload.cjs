const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desktopMusic", {
  install: (choose) => ipcRenderer.invoke("install", choose),
  index: (key) => ipcRenderer.invoke("index", key),
  mount: (key, entries) => ipcRenderer.invoke("mount", key, entries),
  progress: (callback) =>
    ipcRenderer.on("progress", (_, step) => callback(step)),
});
