const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("netplusInstaller", {
  getState: () => ipcRenderer.invoke("installer:state"),
  minimize: () => ipcRenderer.invoke("installer:minimize"),
  close: () => ipcRenderer.invoke("installer:close"),
  browsePath: (input) => ipcRenderer.invoke("installer:browse-path", input),
  startInstall: (config) => ipcRenderer.invoke("installer:start", config),
  openManager: (installDir) => ipcRenderer.invoke("installer:open-manager", installDir),
  onProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("installer:progress", listener);
    return () => ipcRenderer.removeListener("installer:progress", listener);
  },
});
