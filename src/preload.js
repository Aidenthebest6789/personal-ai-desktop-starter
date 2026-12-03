const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("personalAI", {
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (settings) => ipcRenderer.invoke("settings:save", settings),
  getAppVersion: () => ipcRenderer.invoke("app:version"),
  getAppLockState: () => ipcRenderer.invoke("app:lock-state"),
  unlockApp: pin => ipcRenderer.invoke("app:unlock", pin),
  getDuckDuckGoPlugin: () => ipcRenderer.invoke("plugins:duckduckgo:get"),
  setDuckDuckGoPluginEnabled: enabled => ipcRenderer.invoke("plugins:duckduckgo:set-enabled", enabled),
  clearChatHistory: () => ipcRenderer.invoke("history:clear"),
  getStoredDataInfo: () => ipcRenderer.invoke("data:info"),
  openStoredDataFolder: () => ipcRenderer.invoke("data:open"),
  getStartupUpdateResult: () => ipcRenderer.invoke("updates:startup-result"),
  checkForUpdates: () => ipcRenderer.invoke("updates:check"),
  downloadUpdate: () => ipcRenderer.invoke("updates:download"),
  installUpdate: () => ipcRenderer.invoke("updates:install"),
  onUpdateStatus: callback => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("updates:status", listener);
    return () => ipcRenderer.removeListener("updates:status", listener);
  },
  sendChat: (messages) => ipcRenderer.invoke("chat:send", { messages }),
  generateChatTitle: prompt => ipcRenderer.invoke("chat:title", prompt),
  loadHistory: () => ipcRenderer.invoke("history:load"),
  saveHistory: (history) => ipcRenderer.invoke("history:save", history)
});
