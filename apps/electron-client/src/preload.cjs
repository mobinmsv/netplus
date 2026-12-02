const { contextBridge, ipcRenderer } = require("electron");

const api = {
  getConfig: () => ipcRenderer.invoke("netplus:get-config"),
  saveConfig: (input) => ipcRenderer.invoke("netplus:save-config", input),
  getPrinters: () => ipcRenderer.invoke("netplus:get-printers"),
  print: () => ipcRenderer.invoke("netplus:print"),
  openExternal: (url) => ipcRenderer.invoke("netplus:open-external", url),
};

contextBridge.exposeInMainWorld("netplus", Object.freeze(api));
