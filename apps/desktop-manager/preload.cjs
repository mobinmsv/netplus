const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("netplusManager", {
  getState: () => ipcRenderer.invoke("manager:state"),
  getServices: () => ipcRenderer.invoke("manager:services"),
  serviceAction: (name, action) => ipcRenderer.invoke("manager:service", name, action),
  getSettings: () => ipcRenderer.invoke("manager:settings:get"),
  applySettings: (input) => ipcRenderer.invoke("manager:settings:apply", input),
  listSuperAdmins: () => ipcRenderer.invoke("manager:admin:list"),
  resetSuperAdmin: (input) => ipcRenderer.invoke("manager:admin:reset", input),
  agentStatus: () => ipcRenderer.invoke("manager:agent:status"),
  agentStart: () => ipcRenderer.invoke("manager:agent:start"),
  agentPair: (input) => ipcRenderer.invoke("manager:agent:pair", input),
  agentStop: () => ipcRenderer.invoke("manager:agent:stop"),
  setAutostart: (enabled) => ipcRenderer.invoke("manager:agent:autostart", enabled),
  openLogs: () => ipcRenderer.invoke("manager:agent:open-logs"),
  openExternal: (url) => ipcRenderer.invoke("manager:open-external", url),
});
