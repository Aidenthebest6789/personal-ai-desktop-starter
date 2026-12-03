const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const DEFAULT_MODEL = "openai/gpt-oss-120b";
const BASE_URL = "https://api.groq.com/openai/v1";
const THEME_MODES = new Set(["dark", "light", "system"]);
const LANGUAGES = new Set(["en", "es", "fr", "de", "pt", "ja", "ko", "zh"]);
const RESPONSE_LENGTHS = new Set(["short", "balanced", "detailed"]);
const RESPONSE_PERSONALITIES = new Set(["friendly", "professional", "casual", "custom"]);
const HISTORY_RETENTION_PERIODS = new Set(["off", "7", "30", "90", "365"]);
const ACCENT_COLORS = new Set(["rose", "blue", "purple", "green"]);
const pendingWrites = new Map();
const BOOLEAN_PREFERENCE_LABELS = {
  autoRelaunchAfterUpdate: "update relaunch",
  familyFriendlyMode: "family-friendly mode",
  useHardwareAcceleration: "hardware acceleration",
  createDesktopShortcut: "desktop shortcut",
  createStartMenuShortcut: "Start menu shortcut",
  launchOnStartup: "launch on startup",
  autoCheckForUpdates: "automatic update checks",
  confirmBeforeClosing: "close confirmation",
  aiMemoryEnabled: "AI memory",
  saveChatHistory: "chat history saving",
  appLockEnabled: "app lock",
  confirmDestructiveActions: "destructive action confirmation",
  compactInterface: "compact interface",
  animationsEnabled: "animations",
  reduceMotion: "reduced motion"
};

function readBooleanPreference(settings, key, fallback = true) {
  const value = settings[key] === undefined ? fallback : settings[key];
  if (typeof value !== "boolean") {
    throw new Error(`The saved ${BOOLEAN_PREFERENCE_LABELS[key]} setting has an invalid format.`);
  }
  return value;
}

function readEnumPreference(settings, key, allowedValues, fallback) {
  const value = settings[key] === undefined ? fallback : settings[key];
  if (typeof value !== "string" || !allowedValues.has(value)) {
    throw new Error(`The saved ${key} setting has an invalid format.`);
  }
  return value;
}

function readTextPreference(settings, key, fallback = "", maxLength = 500) {
  const value = settings[key] === undefined ? fallback : settings[key];
  if (typeof value !== "string" || value.length > maxLength) {
    throw new Error(`The saved ${key} setting has an invalid format.`);
  }
  return value;
}

function validPinRecord(settings) {
  if (settings.appLockSalt === undefined && settings.appLockHash === undefined) return false;
  if (typeof settings.appLockSalt !== "string" || typeof settings.appLockHash !== "string") {
    throw new Error("The saved app lock PIN has an invalid format.");
  }
  const salt = Buffer.from(settings.appLockSalt, "base64");
  const hash = Buffer.from(settings.appLockHash, "base64");
  if (salt.length !== 16 || hash.length !== 32) {
    throw new Error("The saved app lock PIN has an invalid format.");
  }
  return true;
}

function hashPin(pin, salt) {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(pin, salt, 310000, 32, "sha256", (error, hash) => {
      if (error) reject(new Error(`Could not process the app lock PIN: ${error.message}`, { cause: error }));
      else resolve(hash);
    });
  });
}

async function readJson(file, fallback) {
  let contents;
  try {
    contents = await fs.readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw new Error(`Could not read ${path.basename(file)}: ${error.message}`, { cause: error });
  }

  try {
    return JSON.parse(contents);
  } catch (error) {
    throw new Error(`${path.basename(file)} contains invalid JSON and was not changed.`, { cause: error });
  }
}

async function writeJsonAtomically(file, value) {
  const directory = path.dirname(file);
  const temporaryFile = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  let handle;

  try {
    await fs.mkdir(directory, { recursive: true });
    handle = await fs.open(temporaryFile, "wx", 0o600);
    await handle.writeFile(JSON.stringify(value, null, 2), "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fs.rename(temporaryFile, file);
  } catch (error) {
    if (handle) {
      try {
        await handle.close();
      } catch (closeError) {
        error.closeError = closeError;
      }
    }
    try {
      await fs.unlink(temporaryFile);
    } catch (cleanupError) {
      if (cleanupError.code !== "ENOENT") {
        error.cleanupError = cleanupError;
      }
    }
    throw new Error(`Could not save ${path.basename(file)}: ${error.message}`, { cause: error });
  }
}

function serializeFile(file, operation) {
  const previousWrite = pendingWrites.get(file) || Promise.resolve();
  const pendingWrite = previousWrite.catch(() => {}).then(operation);
  pendingWrites.set(file, pendingWrite);

  return pendingWrite.finally(() => {
    if (pendingWrites.get(file) === pendingWrite) pendingWrites.delete(file);
  });
}

function writeJson(file, value) {
  return serializeFile(file, () => writeJsonAtomically(file, value));
}

async function readJsonAfterPendingWrite(file, fallback) {
  const pendingWrite = pendingWrites.get(file);
  if (pendingWrite) await pendingWrite.catch(() => {});
  return readJson(file, fallback);
}

function createStorage({
  userDataPath,
  safeStorage,
  getShortcutDefaults = () => ({
    createDesktopShortcut: true,
    createStartMenuShortcut: true
  })
}) {
  const settingsFile = () => path.join(userDataPath(), "settings.json");
  const historyFile = () => path.join(userDataPath(), "history.json");
  const pluginSettingsFile = () => path.join(userDataPath(), "plugin-settings.json");
  const updateResultFile = () => path.join(userDataPath(), "update-result.json");

  async function readPluginSettings() {
    const raw = await readJsonAfterPendingWrite(pluginSettingsFile(), {});
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("Saved plugin settings have an invalid format.");
    }
    const duckDuckGoSearchEnabled = raw.duckDuckGoSearchEnabled ?? false;
    if (typeof duckDuckGoSearchEnabled !== "boolean") {
      throw new Error("The DuckDuckGo Search setting has an invalid format.");
    }
    return { duckDuckGoSearchEnabled };
  }

  function savePluginSettings(settings) {
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
      throw new Error("Plugin settings must be provided as an object.");
    }
    if (settings.duckDuckGoSearchEnabled !== undefined &&
      typeof settings.duckDuckGoSearchEnabled !== "boolean") {
      throw new Error("The DuckDuckGo Search setting must be a boolean.");
    }
    const file = pluginSettingsFile();
    return serializeFile(file, async () => {
      const current = await readJson(file, {});
      if (!current || typeof current !== "object" || Array.isArray(current)) {
        throw new Error("Saved plugin settings have an invalid format and were not changed.");
      }
      if (current.duckDuckGoSearchEnabled !== undefined &&
        typeof current.duckDuckGoSearchEnabled !== "boolean") {
        throw new Error("The saved DuckDuckGo Search setting has an invalid format and was not changed.");
      }
      const next = {
        duckDuckGoSearchEnabled: settings.duckDuckGoSearchEnabled ??
          current.duckDuckGoSearchEnabled ?? false
      };
      await writeJsonAtomically(file, next);
      return next;
    });
  }

  function clearPluginSettings() {
    const file = pluginSettingsFile();
    return serializeFile(file, async () => {
      try {
        await fs.unlink(file);
      } catch (error) {
        if (error.code !== "ENOENT") {
          throw new Error(`Could not remove plugin settings: ${error.message}`, { cause: error });
        }
      }
    });
  }

  async function readSettings() {
    const raw = await readJsonAfterPendingWrite(settingsFile(), {});
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("Saved settings have an invalid format.");
    }
    const shortcutDefaults = getShortcutDefaults();
    const autoRelaunchAfterUpdate = readBooleanPreference(raw, "autoRelaunchAfterUpdate");
    const familyFriendlyMode = readBooleanPreference(raw, "familyFriendlyMode");
    const useHardwareAcceleration = readBooleanPreference(raw, "useHardwareAcceleration");
    const launchOnStartup = readBooleanPreference(raw, "launchOnStartup", false);
    const autoCheckForUpdates = readBooleanPreference(raw, "autoCheckForUpdates");
    const confirmBeforeClosing = readBooleanPreference(raw, "confirmBeforeClosing", false);
    const saveChatHistory = readBooleanPreference(raw, "saveChatHistory");
    const appLockEnabled = readBooleanPreference(raw, "appLockEnabled", false);
    const confirmDestructiveActions = readBooleanPreference(raw, "confirmDestructiveActions");
    const compactInterface = readBooleanPreference(raw, "compactInterface", false);
    const animationsEnabled = readBooleanPreference(raw, "animationsEnabled");
    const reduceMotion = readBooleanPreference(raw, "reduceMotion", false);
    const createDesktopShortcut = readBooleanPreference(
      raw,
      "createDesktopShortcut",
      shortcutDefaults.createDesktopShortcut
    );
    const createStartMenuShortcut = readBooleanPreference(
      raw,
      "createStartMenuShortcut",
      shortcutDefaults.createStartMenuShortcut
    );
    const aiMemoryEnabled = readBooleanPreference(raw, "aiMemoryEnabled", false);
    const language = readEnumPreference(raw, "language", LANGUAGES, "en");
    const responseLength = readEnumPreference(raw, "responseLength", RESPONSE_LENGTHS, "balanced");
    const responsePersonality = readEnumPreference(
      raw,
      "responsePersonality",
      RESPONSE_PERSONALITIES,
      "friendly"
    );
    const historyRetention = readEnumPreference(
      raw,
      "historyRetention",
      HISTORY_RETENTION_PERIODS,
      "off"
    );
    const accentColor = readEnumPreference(raw, "accentColor", ACCENT_COLORS, "rose");
    const customPersonality = readTextPreference(raw, "customPersonality");
    const theme = raw.theme === undefined ? "dark" : raw.theme;
    if (typeof theme !== "string" || !THEME_MODES.has(theme)) {
      throw new Error("The saved color theme setting has an invalid format.");
    }
    const hasAppLockPin = validPinRecord(raw);
    if (appLockEnabled && !hasAppLockPin) {
      throw new Error("App lock is enabled but no valid PIN is saved.");
    }

    let apiKey = "";
    if (raw.encryptedKey) {
      if (typeof raw.encryptedKey !== "string") {
        throw new Error("The saved API key has an invalid format.");
      }
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error("Windows secure storage is unavailable; the saved API key cannot be read.");
      }
      try {
        apiKey = safeStorage.decryptString(Buffer.from(raw.encryptedKey, "base64"));
      } catch (error) {
        throw new Error("The saved OpenRouter API key could not be decrypted.", { cause: error });
      }
    }

    let aiMemory = "";
    if (raw.encryptedMemory !== undefined) {
      if (typeof raw.encryptedMemory !== "string") {
        throw new Error("The saved AI memory has an invalid format.");
      }
      if (raw.encryptedMemory) {
        if (!safeStorage.isEncryptionAvailable()) {
          throw new Error("Windows secure storage is unavailable; saved AI memory cannot be read.");
        }
        try {
          aiMemory = safeStorage.decryptString(Buffer.from(raw.encryptedMemory, "base64"));
        } catch (error) {
          throw new Error("Saved AI memory could not be decrypted.", { cause: error });
        }
      }
    }

    return {
      apiKey,
      model: typeof raw.model === "string" && raw.model.trim() ? raw.model : DEFAULT_MODEL,
      baseUrl: BASE_URL,
      autoRelaunchAfterUpdate,
      familyFriendlyMode,
      useHardwareAcceleration,
      launchOnStartup,
      autoCheckForUpdates,
      confirmBeforeClosing,
      saveChatHistory,
      historyRetention,
      appLockEnabled,
      hasAppLockPin,
      confirmDestructiveActions,
      compactInterface,
      animationsEnabled,
      reduceMotion,
      createDesktopShortcut,
      createStartMenuShortcut,
      language,
      responseLength,
      responsePersonality,
      customPersonality,
      accentColor,
      aiMemoryEnabled,
      aiMemory,
      theme
    };
  }

  async function saveSettings(settings) {
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
      throw new Error("Settings must be provided as an object.");
    }
    if (settings.apiKey !== undefined && typeof settings.apiKey !== "string") {
      throw new Error("The API key must be text.");
    }
    if (settings.aiMemory !== undefined && typeof settings.aiMemory !== "string") {
      throw new Error("AI memory must be text.");
    }
    if (settings.aiMemory?.length > 2000) {
      throw new Error("AI memory must be 2000 characters or fewer.");
    }
    if (settings.customPersonality !== undefined &&
      (typeof settings.customPersonality !== "string" || settings.customPersonality.length > 500)) {
      throw new Error("Custom response personality must be 500 characters or fewer.");
    }
    if (settings.language !== undefined && !LANGUAGES.has(settings.language)) {
      throw new Error("The selected language is not supported.");
    }
    if (settings.responseLength !== undefined && !RESPONSE_LENGTHS.has(settings.responseLength)) {
      throw new Error("Response length must be short, balanced, or detailed.");
    }
    if (settings.responsePersonality !== undefined &&
      !RESPONSE_PERSONALITIES.has(settings.responsePersonality)) {
      throw new Error("The selected response personality is not supported.");
    }
    if (settings.historyRetention !== undefined &&
      !HISTORY_RETENTION_PERIODS.has(String(settings.historyRetention))) {
      throw new Error("Chat history retention must be off, 7, 30, 90, or 365 days.");
    }
    if (settings.accentColor !== undefined && !ACCENT_COLORS.has(settings.accentColor)) {
      throw new Error("The selected accent color is not supported.");
    }
    if (settings.appLockPin !== undefined &&
      (typeof settings.appLockPin !== "string" || !/^\d{4,6}$/.test(settings.appLockPin))) {
      if (settings.appLockPin !== "") {
        throw new Error("The app lock PIN must contain 4 to 6 numbers.");
      }
    }
    for (const [key, label] of Object.entries(BOOLEAN_PREFERENCE_LABELS)) {
      if (settings[key] !== undefined && typeof settings[key] !== "boolean") {
        throw new Error(`The ${label} setting must be a boolean.`);
      }
    }
    if (settings.theme !== undefined && !THEME_MODES.has(settings.theme)) {
      throw new Error("The color theme setting must be dark, light, or system.");
    }

    const file = settingsFile();

    return serializeFile(file, async () => {
      const current = await readJson(file, {});
      if (!current || typeof current !== "object" || Array.isArray(current)) {
        throw new Error("Saved settings have an invalid format and were not changed.");
      }
      for (const [key, label] of Object.entries(BOOLEAN_PREFERENCE_LABELS)) {
        if (current[key] !== undefined && typeof current[key] !== "boolean") {
          throw new Error(`The saved ${label} setting has an invalid format and was not changed.`);
        }
      }
      if (current.encryptedMemory !== undefined && typeof current.encryptedMemory !== "string") {
        throw new Error("Saved AI memory has an invalid format and settings were not changed.");
      }
      readEnumPreference(current, "language", LANGUAGES, "en");
      readEnumPreference(current, "responseLength", RESPONSE_LENGTHS, "balanced");
      readEnumPreference(current, "responsePersonality", RESPONSE_PERSONALITIES, "friendly");
      readEnumPreference(current, "historyRetention", HISTORY_RETENTION_PERIODS, "off");
      readEnumPreference(current, "accentColor", ACCENT_COLORS, "rose");
      readTextPreference(current, "customPersonality");
      if (current.theme !== undefined && !THEME_MODES.has(current.theme)) {
        throw new Error("The saved color theme setting has an invalid format and was not changed.");
      }
      const currentHasAppLockPin = validPinRecord(current);

      const apiKey = (settings.apiKey || "").trim();
      const shortcutDefaults = getShortcutDefaults();
      const next = {
        model: typeof settings.model === "string" && settings.model.trim()
          ? settings.model.trim()
          : DEFAULT_MODEL,
        baseUrl: BASE_URL,
        autoRelaunchAfterUpdate: settings.autoRelaunchAfterUpdate ?? current.autoRelaunchAfterUpdate ?? true,
        familyFriendlyMode: settings.familyFriendlyMode ?? current.familyFriendlyMode ?? true,
        useHardwareAcceleration: settings.useHardwareAcceleration ?? current.useHardwareAcceleration ?? true,
        launchOnStartup: settings.launchOnStartup ?? current.launchOnStartup ?? false,
        autoCheckForUpdates: settings.autoCheckForUpdates ?? current.autoCheckForUpdates ?? true,
        confirmBeforeClosing: settings.confirmBeforeClosing ?? current.confirmBeforeClosing ?? false,
        saveChatHistory: settings.saveChatHistory ?? current.saveChatHistory ?? true,
        historyRetention: String(settings.historyRetention ?? current.historyRetention ?? "off"),
        appLockEnabled: settings.appLockEnabled ?? current.appLockEnabled ?? false,
        confirmDestructiveActions: settings.confirmDestructiveActions ?? current.confirmDestructiveActions ?? true,
        compactInterface: settings.compactInterface ?? current.compactInterface ?? false,
        animationsEnabled: settings.animationsEnabled ?? current.animationsEnabled ?? true,
        reduceMotion: settings.reduceMotion ?? current.reduceMotion ?? false,
        createDesktopShortcut: settings.createDesktopShortcut ?? current.createDesktopShortcut ?? shortcutDefaults.createDesktopShortcut,
        createStartMenuShortcut: settings.createStartMenuShortcut ?? current.createStartMenuShortcut ?? shortcutDefaults.createStartMenuShortcut,
        language: settings.language ?? current.language ?? "en",
        responseLength: settings.responseLength ?? current.responseLength ?? "balanced",
        responsePersonality: settings.responsePersonality ?? current.responsePersonality ?? "friendly",
        customPersonality: settings.customPersonality?.trim() ?? current.customPersonality ?? "",
        accentColor: settings.accentColor ?? current.accentColor ?? "rose",
        aiMemoryEnabled: settings.aiMemoryEnabled ?? current.aiMemoryEnabled ?? false,
        theme: settings.theme ?? current.theme ?? "dark"
      };

      if (apiKey) {
        if (!safeStorage.isEncryptionAvailable()) {
          throw new Error("Windows secure storage is unavailable. Your API key was not saved.");
        }
        try {
          next.encryptedKey = safeStorage.encryptString(apiKey).toString("base64");
        } catch (error) {
          throw new Error(`The API key could not be encrypted: ${error.message}`, { cause: error });
        }
      } else if (current.encryptedKey) {
        next.encryptedKey = current.encryptedKey;
      }

      const appLockPin = settings.appLockPin || "";
      if (next.appLockEnabled) {
        if (appLockPin) {
          const salt = crypto.randomBytes(16);
          next.appLockSalt = salt.toString("base64");
          next.appLockHash = (await hashPin(appLockPin, salt)).toString("base64");
        } else if (currentHasAppLockPin) {
          next.appLockSalt = current.appLockSalt;
          next.appLockHash = current.appLockHash;
        } else {
          throw new Error("Enter a 4–6 digit PIN before enabling the app lock.");
        }
      }

      let aiMemory = settings.aiMemory?.trim();
      if (aiMemory === undefined && current.encryptedMemory) {
        if (!safeStorage.isEncryptionAvailable()) {
          throw new Error("Windows secure storage is unavailable; saved AI memory cannot be updated.");
        }
        try {
          aiMemory = safeStorage.decryptString(Buffer.from(current.encryptedMemory, "base64"));
        } catch (error) {
          throw new Error("Saved AI memory could not be decrypted.", { cause: error });
        }
      }
      if (aiMemory) {
        if (!safeStorage.isEncryptionAvailable()) {
          throw new Error("Windows secure storage is unavailable. AI memory was not saved.");
        }
        try {
          next.encryptedMemory = safeStorage.encryptString(aiMemory).toString("base64");
        } catch (error) {
          throw new Error(`AI memory could not be encrypted: ${error.message}`, { cause: error });
        }
      } else if (settings.aiMemory === undefined && current.encryptedMemory) {
        next.encryptedMemory = current.encryptedMemory;
      }

      await writeJsonAtomically(file, next);
      return {
        model: next.model,
        hasApiKey: Boolean(next.encryptedKey),
        autoRelaunchAfterUpdate: next.autoRelaunchAfterUpdate,
        familyFriendlyMode: next.familyFriendlyMode,
        useHardwareAcceleration: next.useHardwareAcceleration,
        launchOnStartup: next.launchOnStartup,
        autoCheckForUpdates: next.autoCheckForUpdates,
        confirmBeforeClosing: next.confirmBeforeClosing,
        saveChatHistory: next.saveChatHistory,
        historyRetention: next.historyRetention,
        appLockEnabled: next.appLockEnabled,
        hasAppLockPin: Boolean(next.appLockHash),
        confirmDestructiveActions: next.confirmDestructiveActions,
        compactInterface: next.compactInterface,
        animationsEnabled: next.animationsEnabled,
        reduceMotion: next.reduceMotion,
        createDesktopShortcut: next.createDesktopShortcut,
        createStartMenuShortcut: next.createStartMenuShortcut,
        language: next.language,
        responseLength: next.responseLength,
        responsePersonality: next.responsePersonality,
        customPersonality: next.customPersonality,
        accentColor: next.accentColor,
        aiMemoryEnabled: next.aiMemoryEnabled,
        aiMemory: aiMemory || "",
        theme: next.theme
      };
    });
  }

  async function verifyAppLockPin(pin) {
    if (typeof pin !== "string" || !/^\d{4,6}$/.test(pin)) return false;
    const raw = await readJsonAfterPendingWrite(settingsFile(), {});
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("Saved settings have an invalid format.");
    }
    if (!raw.appLockEnabled || !validPinRecord(raw)) return false;
    const salt = Buffer.from(raw.appLockSalt, "base64");
    const expected = Buffer.from(raw.appLockHash, "base64");
    const actual = await hashPin(pin, salt);
    return crypto.timingSafeEqual(actual, expected);
  }

  async function getAppLockRecord() {
    const raw = await readJsonAfterPendingWrite(settingsFile(), {});
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("Saved settings have an invalid format.");
    }
    if (!validPinRecord(raw)) return null;
    return { salt: raw.appLockSalt, hash: raw.appLockHash };
  }

  function restoreAppLockRecord(record) {
    if (record !== null && (!record || typeof record !== "object" ||
      !validPinRecord({ appLockSalt: record.salt, appLockHash: record.hash }))) {
      throw new Error("The app lock rollback record has an invalid format.");
    }
    const file = settingsFile();
    return serializeFile(file, async () => {
      const current = await readJson(file, {});
      if (!current || typeof current !== "object" || Array.isArray(current)) {
        throw new Error("Saved settings have an invalid format and were not changed.");
      }
      delete current.appLockSalt;
      delete current.appLockHash;
      if (record) {
        current.appLockSalt = record.salt;
        current.appLockHash = record.hash;
      }
      await writeJsonAtomically(file, current);
    });
  }

  async function loadHistory({ retentionDays = "off" } = {}) {
    const history = await readJsonAfterPendingWrite(historyFile(), []);
    if (!Array.isArray(history)) throw new Error("Saved chat history has an invalid format.");
    if (history.length === 0) return [];

    if (history.every(message => message && ["user", "assistant"].includes(message.role) && typeof message.content === "string")) {
      const timestamp = new Date().toISOString();
      const migrated = [{
        id: "legacy-conversation",
        title: "New chat",
        createdAt: timestamp,
        updatedAt: timestamp,
        messages: history
      }];
      await writeJson(historyFile(), migrated);
      return migrated;
    }

    if (history.some(item =>
      !item ||
      typeof item.id !== "string" ||
      typeof item.title !== "string" ||
      !Array.isArray(item.messages) ||
      item.messages.some(message =>
        !message ||
        !["user", "assistant"].includes(message.role) ||
        typeof message.content !== "string"
      )
    )) {
      throw new Error("Saved conversations have an invalid format.");
    }
    if (retentionDays !== "off") {
      const cutoff = Date.now() - Number(retentionDays) * 24 * 60 * 60 * 1000;
      const retained = history.filter(chat => {
        const timestamp = Date.parse(chat.updatedAt || chat.createdAt || "");
        return !Number.isFinite(timestamp) || timestamp >= cutoff;
      });
      if (retained.length !== history.length) {
        await writeJson(historyFile(), retained);
      }
      return retained.slice(-100);
    }
    return history.slice(-100);
  }

  async function saveHistory(history) {
    if (!Array.isArray(history)) throw new Error("Chat history must be provided as a list.");
    if (history.some(item =>
      !item ||
      typeof item.id !== "string" ||
      typeof item.title !== "string" ||
      !Array.isArray(item.messages) ||
      item.messages.some(message =>
        !message ||
        !["user", "assistant"].includes(message.role) ||
        typeof message.content !== "string"
      )
    )) {
      throw new Error("Every saved conversation must have an ID, title, and valid messages.");
    }
    await writeJson(historyFile(), history.slice(-100));
    return true;
  }

  function clearHistory() {
    return writeJson(historyFile(), []);
  }

  async function getDataFileSizes() {
    const files = ["settings.json", "history.json", "update-result.json"];
    const sizes = {};
    for (const name of files) {
      try {
        const stat = await fs.stat(path.join(userDataPath(), name));
        sizes[name] = stat.size;
      } catch (error) {
        if (error.code === "ENOENT") sizes[name] = 0;
        else throw new Error(`Could not inspect ${name}: ${error.message}`, { cause: error });
      }
    }
    return sizes;
  }

  function recordPendingUpdate(fromVersion, targetVersion) {
    return writeJson(updateResultFile(), { status: "pending", fromVersion, targetVersion });
  }

  function recordUpdateFailure(fromVersion, targetVersion, reason) {
    return writeJson(updateResultFile(), {
      status: "failed",
      fromVersion,
      targetVersion,
      reason
    });
  }

  async function consumeUpdateResult(currentVersion) {
    const file = updateResultFile();
    const result = await readJsonAfterPendingWrite(file, null);
    if (!result) return null;
    if (!result || typeof result !== "object" || !["pending", "failed"].includes(result.status)) {
      throw new Error("Saved update result has an invalid format.");
    }
    await fs.unlink(file);

    if (result.status === "failed") {
      return {
        type: "failure",
        title: "Personal AI failed to update",
        message: result.reason || `The update to version ${result.targetVersion} failed.`
      };
    }

    if (result.status === "pending" && currentVersion === result.targetVersion) {
      return {
        type: "success",
        title: "Personal AI has officially updated!",
        message: `You are now running version ${currentVersion}.`
      };
    }

    if (result.status === "pending") {
      return {
        type: "failure",
        title: "Personal AI failed to update",
        message: `The update to version ${result.targetVersion} did not finish. Personal AI is still on version ${currentVersion}.`
      };
    }

    throw new Error("Saved update result has an invalid format.");
  }

  return {
    readSettings,
    saveSettings,
    readPluginSettings,
    savePluginSettings,
    clearPluginSettings,
    verifyAppLockPin,
    getAppLockRecord,
    restoreAppLockRecord,
    loadHistory,
    saveHistory,
    clearHistory,
    getDataFileSizes,
    recordPendingUpdate,
    recordUpdateFailure,
    consumeUpdateResult
  };
}

module.exports = { createStorage, DEFAULT_MODEL };
