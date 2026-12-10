/* ==========================================================================
   Personal AI - Preload script
   --------------------------------------------------------------------------
   Exposes a small, explicit API to the renderer as `window.personalAI`.
   The renderer never touches ipcRenderer directly: every call goes through
   one of the named channels below.
   ========================================================================== */

const { contextBridge, ipcRenderer } = require("electron");

/* ------------------------------------------------------------------------
   IPC channels (must match the handlers registered in main.js)
   ------------------------------------------------------------------------ */

const CHANNELS = Object.freeze({
  app: {
    version: "app:version",
    lockState: "app:lock-state",
    unlock: "app:unlock"
  },
  settings: {
    get: "settings:get",
    save: "settings:save"
  },
  plugins: {
    duckDuckGoGet: "plugins:duckduckgo:get",
    duckDuckGoSetEnabled: "plugins:duckduckgo:set-enabled",
    duckDuckGoStatus: "plugins:duckduckgo:status"
  },
  updates: {
    startupResult: "updates:startup-result",
    check: "updates:check",
    download: "updates:download",
    install: "updates:install",
    status: "updates:status"
  },
  chat: {
    send: "chat:send",
    title: "chat:title",
    providerFallback: "chat:providerFallback"
  },
  providers: {
    models: "providers:models"
  },
  history: {
    load: "history:load",
    save: "history:save",
    clear: "history:clear"
  },
  data: {
    info: "data:info",
    open: "data:open"
  }
});

/* ------------------------------------------------------------------------
   Helpers
   ------------------------------------------------------------------------ */

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

/**
 * Subscribes to a main-process event and returns an unsubscribe function.
 * The raw IPC event object is never handed to the renderer, and calling the
 * returned function more than once is safe.
 */
function subscribe(channel, callback) {
  if (typeof callback !== "function") {
    throw new TypeError(`A callback function is required to listen to "${channel}".`);
  }

  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);

  let subscribed = true;
  return () => {
    if (!subscribed) return;
    subscribed = false;
    ipcRenderer.removeListener(channel, listener);
  };
}

/* ------------------------------------------------------------------------
   Exposed API
   ------------------------------------------------------------------------ */

const personalAI = {
  // ---- App info & lock screen ---------------------------------------------
  getAppVersion: () => invoke(CHANNELS.app.version),
  getAppLockState: () => invoke(CHANNELS.app.lockState),
  unlockApp: pin => invoke(CHANNELS.app.unlock, pin),

  // ---- Settings -----------------------------------------------------------
  getSettings: () => invoke(CHANNELS.settings.get),
  saveSettings: settings => invoke(CHANNELS.settings.save, settings),

  // ---- Plugins ------------------------------------------------------------
  getDuckDuckGoPlugin: () => invoke(CHANNELS.plugins.duckDuckGoGet),
  setDuckDuckGoPluginEnabled: enabled => invoke(CHANNELS.plugins.duckDuckGoSetEnabled, enabled),
  onDuckDuckGoPluginStatus: callback => subscribe(CHANNELS.plugins.duckDuckGoStatus, callback),

  // ---- Updates ------------------------------------------------------------
  getStartupUpdateResult: () => invoke(CHANNELS.updates.startupResult),
  checkForUpdates: () => invoke(CHANNELS.updates.check),
  downloadUpdate: () => invoke(CHANNELS.updates.download),
  installUpdate: () => invoke(CHANNELS.updates.install),
  onUpdateStatus: callback => subscribe(CHANNELS.updates.status, callback),

  // ---- Chat ---------------------------------------------------------------
  sendChat: messages => invoke(CHANNELS.chat.send, { messages }),
  generateChatTitle: prompt => invoke(CHANNELS.chat.title, prompt),
  onProviderFallback: callback => subscribe(CHANNELS.chat.providerFallback, callback),

  // ---- Providers ------------------------------------------------------------
  getProviderModels: providerId => invoke(CHANNELS.providers.models, providerId),

  // ---- Chat history -------------------------------------------------------
  loadHistory: () => invoke(CHANNELS.history.load),
  saveHistory: history => invoke(CHANNELS.history.save, history),
  clearChatHistory: () => invoke(CHANNELS.history.clear),

  // ---- Local data ---------------------------------------------------------
  getStoredDataInfo: () => invoke(CHANNELS.data.info),
  openStoredDataFolder: () => invoke(CHANNELS.data.open)
};

contextBridge.exposeInMainWorld("personalAI", Object.freeze(personalAI));