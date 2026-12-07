// Portal renderers (trusted server origin and its window.open children) get only
// the local print bridge. Config mutation stays in preload.cjs (setup.html only).
const { contextBridge, ipcRenderer } = require("electron");

const api = {
  print: () => ipcRenderer.invoke("netplus:print"),
  getPrinters: () => ipcRenderer.invoke("netplus:get-printers"),
};

contextBridge.exposeInMainWorld("netplusDesktop", Object.freeze(api));
