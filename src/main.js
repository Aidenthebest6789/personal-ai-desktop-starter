
const { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } = require("electron");
const { autoUpdater } = require("electron-updater");
const fs = require("node:fs");
const path = require("path");
const { buildChatMessages } = require("./chat-policy");
const { createStorage } = require("./storage");
const { getUpdateCheckStatus } = require("./update-status");
const APP_DISPLAY_NAME = "Personal AI";

if (process.platform === "win32") {
  app.setAppUserModelId("local.personalaidesktop");
}

let mainWindow;
let availableUpdateVersion = null;
let downloadedUpdateVersion = null;
let hardwareAccelerationAtStartup = true;
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = false;

function getShortcutPath(location) {
  const shortcutName = `${APP_DISPLAY_NAME}.lnk`;
  if (location === "desktop") {
    return path.join(app.getPath("desktop"), shortcutName);
  }
  if (location === "startMenu") {
    return path.join(
      app.getPath("appData"),
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
      APP_DISPLAY_NAME,
      shortcutName
    );
  }
  throw new Error("Unknown shortcut location.");
}

function getShortcutDefaults() {
  if (process.platform !== "win32" || !app.isPackaged) {
    return { createDesktopShortcut: true, createStartMenuShortcut: true };
  }
  return {
    createDesktopShortcut: fs.existsSync(getShortcutPath("desktop")),
    createStartMenuShortcut: fs.existsSync(getShortcutPath("startMenu"))
  };
}

async function setShortcut(location, enabled) {
  if (process.platform !== "win32" || !app.isPackaged) {
    throw new Error("Shortcut changes are only available in the installed Windows app.");
  }

  const shortcutPath = getShortcutPath(location);
  if (!enabled) {
    try {
      await fs.promises.unlink(shortcutPath);
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw new Error(`Could not remove shortcut ${shortcutPath}: ${error.message}`, { cause: error });
      }
    }

    if (location === "startMenu") {
      try {
        await fs.promises.rmdir(path.dirname(shortcutPath));
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "ENOTEMPTY") {
          throw new Error(`Could not clean up the Start menu shortcut folder: ${error.message}`, { cause: error });
        }
      }
    }
    return;
  }

  await fs.promises.mkdir(path.dirname(shortcutPath), { recursive: true });
  const operation = fs.existsSync(shortcutPath) ? "replace" : "create";
  const written = shell.writeShortcutLink(shortcutPath, operation, {
    target: app.getPath("exe"),
    description: "Personal AI",
    icon: getApplicationIconPath(),
    iconIndex: 0
  });
  if (!written) throw new Error(`Windows could not create shortcut ${shortcutPath}.`);
}

async function applyShortcutPreferences(settings) {
  await setShortcut("desktop", settings.createDesktopShortcut);
  await setShortcut("startMenu", settings.createStartMenuShortcut);
}

async function refreshExistingShortcutIcons() {
  if (!app.isPackaged || process.platform !== "win32") return;

  const settings = await storage.readSettings();
  const iconPath = getApplicationIconPath();
  for (const [location, preference] of [
    ["desktop", "createDesktopShortcut"],
    ["startMenu", "createStartMenuShortcut"]
  ]) {
    const shortcutPath = getShortcutPath(location);
    if (!settings[preference] || !fs.existsSync(shortcutPath)) continue;
    const shortcut = shell.readShortcutLink(shortcutPath);
    if (path.resolve(shortcut.icon || "") !== path.resolve(iconPath)) {
      await setShortcut(location, true);
    }
  }
}

function getPersistablePreferences(settings) {
  return {
    apiKey: "",
    model: settings.model,
    autoRelaunchAfterUpdate: settings.autoRelaunchAfterUpdate,
    familyFriendlyMode: settings.familyFriendlyMode,
    useHardwareAcceleration: settings.useHardwareAcceleration,
    createDesktopShortcut: settings.createDesktopShortcut,
    createStartMenuShortcut: settings.createStartMenuShortcut,
    theme: settings.theme
  };
}

function getApplicationIconPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "personal-ai-app-icon.ico")
    : path.join(__dirname, "assets", "personal-ai-app-icon.ico");
}

const storage = createStorage({
  userDataPath: () => app.getPath("userData"),
  safeStorage,
  getShortcutDefaults
});

const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
const DEFAULT_MODEL = "openai/gpt-oss-120b";

function applyHardwareAccelerationPreference() {
  try {
    const settingsPath = path.join(app.getPath("userData"), "settings.json");
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    if (settings.useHardwareAcceleration === false) {
      hardwareAccelerationAtStartup = false;
      app.disableHardwareAcceleration();
    } else if (
      settings.useHardwareAcceleration !== undefined &&
      typeof settings.useHardwareAcceleration !== "boolean"
    ) {
      console.error("The saved hardware acceleration setting is invalid; hardware acceleration remains enabled.");
    }
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.error("Could not read the hardware acceleration setting before startup.", error);
    }
  }
}

applyHardwareAccelerationPreference();

async function requestChatCompletion(settings, messages, { temperature = 0.7, maxTokens = 2048 } = {}) {
  const response = await fetch(`${GROQ_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${settings.apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: settings.model || DEFAULT_MODEL,
      messages,
      temperature,
      max_tokens: maxTokens
    })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error("Invalid Groq API key. Check your key in Settings.");
    }
    if (response.status === 429) {
      throw new Error("Groq rate limit reached. Wait for your limit to reset or check your Groq usage.");
    }
    throw new Error(data?.error?.message || `Groq request failed (${response.status}).`);
  }
  return data?.choices?.[0]?.message?.content || "The model returned an empty response.";
}

function sendUpdateStatus(status) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("updates:status", status);
  }
}

function writeUpdaterLog(level, message) {
  const logFile = path.join(app.getPath("userData"), "updater.log");
  const line = `${new Date().toISOString()} [${level}] ${String(message)}\n`;
  try {
    fs.appendFileSync(logFile, line, "utf8");
  } catch (error) {
    console.error(`Could not write updater log to ${logFile}.`, error);
  }
}

autoUpdater.on("checking-for-update", () => {
  sendUpdateStatus({ status: "checking", message: "Checking for updates…" });
});
autoUpdater.on("update-available", info => {
  availableUpdateVersion = info.version;
  sendUpdateStatus({
    ...getUpdateCheckStatus({ isUpdateAvailable: true, updateInfo: info }),
    status: "downloading",
    percent: 0,
    message: `Version ${info.version} is available. Downloading it in the background…`
  });
});
autoUpdater.on("update-not-available", info => {
  availableUpdateVersion = null;
  sendUpdateStatus(getUpdateCheckStatus({ isUpdateAvailable: false, updateInfo: info }));
});
autoUpdater.on("download-progress", progress => {
  sendUpdateStatus({
    status: "downloading",
    percent: Math.round(progress.percent),
    message: `Downloading update… ${Math.round(progress.percent)}%`
  });
});
autoUpdater.on("update-downloaded", info => {
  downloadedUpdateVersion = info.version;
  sendUpdateStatus({
    ...getUpdateCheckStatus({ isUpdateAvailable: true, updateInfo: info }),
    status: "downloaded",
    message: `Version ${info.version} is ready to install.`
  });
});
autoUpdater.on("error", error => {
  sendUpdateStatus({
    status: "error",
    version: availableUpdateVersion,
    canRetryDownload: Boolean(availableUpdateVersion),
    message: error.message || "Update check failed."
  });
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 820,
    minHeight: 600,
    show: false,
    backgroundColor: "#11131a",
    icon: getApplicationIconPath(),
    title: "Personal AI",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
    mainWindow.focus();
  });
  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, url, isMainFrame) => {
    if (!isMainFrame) return;
    const message = `Personal AI could not load its window (${errorCode}): ${errorDescription}\n\n${url}`;
    console.error(message);
    dialog.showErrorBox("Personal AI could not start", message);
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    const message = `The app window stopped unexpectedly (${details.reason}).`;
    console.error(message, details);
    dialog.showErrorBox("Personal AI stopped unexpectedly", message);
  });

  mainWindow.loadFile(path.join(__dirname, "index.html"));
}

app.whenReady().then(() => {
  autoUpdater.logger = {
    info: message => writeUpdaterLog("INFO", message),
    warn: message => writeUpdaterLog("WARN", message),
    error: message => writeUpdaterLog("ERROR", message)
  };

  ipcMain.handle("app:version", () => app.getVersion());
  ipcMain.handle("updates:startup-result", () => storage.consumeUpdateResult(app.getVersion()));
  ipcMain.handle("updates:check", async () => {
    if (!app.isPackaged) {
      return { status: "development", message: "Update checks are available in the installed app." };
    }
    try {
      autoUpdater.checkForUpdates().catch(error => {
        const result = {
          status: "error",
          version: availableUpdateVersion,
          canRetryDownload: Boolean(availableUpdateVersion),
          message: error.message || "Update check failed."
        };
        sendUpdateStatus(result);
      });
      return { status: "checking", message: "Checking for updates…" };
    } catch (error) {
      const result = { status: "error", message: error.message || "Update check failed." };
      sendUpdateStatus(result);
      return result;
    }
  });
  ipcMain.handle("updates:download", async () => {
    if (!app.isPackaged) throw new Error("Install the app to download updates.");
    if (!availableUpdateVersion) throw new Error("Check for updates before downloading.");
    const targetVersion = availableUpdateVersion;
    try {
      await autoUpdater.downloadUpdate();
      return true;
    } catch (error) {
      try {
        await storage.recordUpdateFailure(app.getVersion(), targetVersion, error.message);
      } catch (saveError) {
        console.error("Could not save the failed update result.", saveError);
      }
      throw error;
    }
  });
  ipcMain.handle("updates:install", async () => {
    if (!app.isPackaged) throw new Error("Install the app to apply updates.");
    if (!downloadedUpdateVersion) throw new Error("Download an update before installing it.");
    const settings = await storage.readSettings();
    const relaunchAfterUpdate = settings.autoRelaunchAfterUpdate;
    await storage.recordPendingUpdate(app.getVersion(), downloadedUpdateVersion);
    autoUpdater.logger.info(
      `Requesting update install with isSilent=true, isForceRunAfter=${relaunchAfterUpdate}; expected NSIS args: --updated /S${relaunchAfterUpdate ? " --force-run" : ""}.`
    );
    autoUpdater.quitAndInstall(true, relaunchAfterUpdate);
    return true;
  });

  // Get settings
  ipcMain.handle("settings:get", async () => {
    const s = await storage.readSettings();

    return {
      model: s.model || DEFAULT_MODEL,
      hasApiKey: Boolean(s.apiKey),
      autoRelaunchAfterUpdate: s.autoRelaunchAfterUpdate,
      familyFriendlyMode: s.familyFriendlyMode,
      useHardwareAcceleration: s.useHardwareAcceleration,
      createDesktopShortcut: s.createDesktopShortcut,
      createStartMenuShortcut: s.createStartMenuShortcut,
      theme: s.theme,
      hardwareAccelerationRestartRequired: s.useHardwareAcceleration !== hardwareAccelerationAtStartup,
      provider: "Groq"
    };
  });

  // Save settings
  ipcMain.handle("settings:save", async (_event, settings) => {
    const previousSettings = await storage.readSettings();
    const savedSettings = await storage.saveSettings({
      ...settings,
      baseUrl: GROQ_BASE_URL,
      model: settings.model || DEFAULT_MODEL
    });
    if (!app.isPackaged || process.platform !== "win32") return savedSettings;

    try {
      await applyShortcutPreferences(savedSettings);
    } catch (error) {
      const rollbackErrors = [];
      for (const [location, preference] of [
        ["desktop", "createDesktopShortcut"],
        ["startMenu", "createStartMenuShortcut"]
      ]) {
        try {
          await setShortcut(location, previousSettings[preference]);
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError);
        }
      }
      try {
        await storage.saveSettings(getPersistablePreferences(previousSettings));
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
      if (rollbackErrors.length) {
        console.error("Could not fully restore shortcut settings after an update failed.", rollbackErrors);
      }
      const rollbackMessage = rollbackErrors.length
        ? " The previous settings could not be fully restored."
        : " The previous settings were restored.";
      throw new Error(`Could not apply shortcut preferences: ${error.message}.${rollbackMessage}`, { cause: error });
    }
    return savedSettings;
  });

  // Send chat message to Groq
  ipcMain.handle("chat:send", async (_event, payload) => {
    const settings = await storage.readSettings();

    if (!settings.apiKey) {
      throw new Error("Add your Groq API key in Settings first.");
    }

    const messages = buildChatMessages(payload?.messages, settings.familyFriendlyMode);
    return requestChatCompletion(settings, messages);
  });

  ipcMain.handle("chat:title", async (_event, prompt) => {
    const settings = await storage.readSettings();
    if (!settings.apiKey) throw new Error("Add your Groq API key in Settings first.");
    if (typeof prompt !== "string" || !prompt.trim()) {
      throw new Error("A first message is required to generate a conversation title.");
    }
    const answer = await requestChatCompletion(settings, [
      {
        role: "system",
        content: "Create a short, neutral, family-friendly title of 2 to 6 words for this conversation. Return only the title, with no quotes or explanation."
      },
      { role: "user", content: prompt.trim().slice(0, 2000) }
    ], { temperature: 0.2, maxTokens: 24 });
    return answer
      .split(/\r?\n/, 1)[0]
      .replace(/^\s*(?:title:\s*)?["'`“”]+|["'`“”]+\s*$/g, "")
      .trim()
      .slice(0, 60);
  });

  // Chat history
  ipcMain.handle("history:load", () => storage.loadHistory());
  ipcMain.handle("history:save", (_event, history) =>
    storage.saveHistory(history)
  );

  createWindow();
  refreshExistingShortcutIcons().catch(error => {
    console.error("Could not refresh Personal AI shortcut icons.", error);
  });
  mainWindow.webContents.once("did-finish-load", () => {
    if (app.isPackaged) autoUpdater.checkForUpdates().catch(error => {
      sendUpdateStatus({ status: "error", message: error.message || "Update check failed." });
    });
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});