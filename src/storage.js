/* ==========================================================================
   Personal AI - Local storage
   --------------------------------------------------------------------------
   1. Imports
   2. Constants
   3. Validation helpers
   4. File helpers (atomic, serialized writes)
   5. Storage factory
        - Secrets (safeStorage, one API key per provider)
        - Plugin settings
        - App settings
        - App lock
        - Chat history
        - Local data info
        - Update results
   6. Exports
   ========================================================================== */

/* ------------------------------------------------------------------------
   1. Imports
   ------------------------------------------------------------------------ */

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { PROVIDERS, getProvider, normalizeBaseUrl, cleanApiKey } = require("./providers");

/* ------------------------------------------------------------------------
   2. Constants
   ------------------------------------------------------------------------ */

const DEFAULT_MODEL = "openai/gpt-oss-120b";
const BASE_URL = "https://api.groq.com/openai/v1";

const THEME_MODES = new Set(["dark", "light", "system"]);
const LANGUAGES = new Set(["en", "es", "fr", "de", "pt", "ja", "ko", "zh"]);
const RESPONSE_LENGTHS = new Set(["short", "balanced", "detailed"]);
const RESPONSE_PERSONALITIES = new Set(["friendly", "professional", "casual", "custom"]);
const HISTORY_RETENTION_PERIODS = new Set(["off", "7", "30", "90", "365"]);
const ACCENT_COLORS = new Set(["rose", "blue", "purple", "green"]);
const MESSAGE_ROLES = new Set(["user", "assistant"]);

const MAX_AI_MEMORY_LENGTH = 2000;
const MAX_CUSTOM_PERSONALITY_LENGTH = 500;
const MAX_SAVED_CONVERSATIONS = 100;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const PIN_PATTERN = /^\d{4,6}$/;
const PIN_SALT_BYTES = 16;
const PIN_HASH_BYTES = 32;
const PIN_ITERATIONS = 310000;

// Provider ids come from providers.js. "openai-compatible" is the older id for "custom" and is
// still accepted so existing settings and the current settings page keep working.
const PROVIDER_IDS = [...PROVIDERS.map(provider => provider.id), "openai-compatible"];

// API keys are stored one per provider, under these names.
const KEY_SLOTS = new Set(PROVIDERS.map(provider => provider.id));

// Local-server providers were removed. Saved settings that used them become "custom".
const LEGACY_PROVIDER_IDS = { ollama: "custom", lmstudio: "custom" };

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

// Order matters: it is the order in which saved values are validated.
function getBooleanDefaults(shortcutDefaults) {
  return {
    autoRelaunchAfterUpdate: true,
    familyFriendlyMode: true,
    useHardwareAcceleration: true,
    launchOnStartup: false,
    autoCheckForUpdates: true,
    confirmBeforeClosing: false,
    saveChatHistory: true,
    appLockEnabled: false,
    confirmDestructiveActions: true,
    compactInterface: false,
    animationsEnabled: true,
    reduceMotion: false,
    createDesktopShortcut: shortcutDefaults.createDesktopShortcut,
    createStartMenuShortcut: shortcutDefaults.createStartMenuShortcut,
    aiMemoryEnabled: false
  };
}

// Enum-style settings: allowed values and the fallback used when unset.
const ENUM_PREFERENCES = {
  language: { allowed: LANGUAGES, fallback: "en" },
  responseLength: { allowed: RESPONSE_LENGTHS, fallback: "balanced" },
  responsePersonality: { allowed: RESPONSE_PERSONALITIES, fallback: "friendly" },
  historyRetention: { allowed: HISTORY_RETENTION_PERIODS, fallback: "off" },
  accentColor: { allowed: ACCENT_COLORS, fallback: "rose" },
  provider: { allowed: new Set(PROVIDER_IDS), fallback: "groq" },
  fallbackProvider: { allowed: new Set(["", ...PROVIDER_IDS]), fallback: "" }
};

// Error messages shown when an incoming (to-be-saved) enum value is invalid.
const ENUM_SAVE_ERRORS = {
  language: "The selected language is not supported.",
  responseLength: "Response length must be short, balanced, or detailed.",
  responsePersonality: "The selected response personality is not supported.",
  historyRetention: "Chat history retention must be off, 7, 30, 90, or 365 days.",
  accentColor: "The selected accent color is not supported.",
  provider: "The selected AI provider is not supported.",
  fallbackProvider: "The selected fallback provider is not supported."
};

// The settings page may show providers as display text; storage keeps them as ids.
const PROVIDER_ALIASES = {
  "openai-compatible": "openai-compatible",
  "openai compatible": "openai-compatible",
  "lm studio": "custom",
  "none": "",
  ...LEGACY_PROVIDER_IDS
};
for (const provider of PROVIDERS) {
  PROVIDER_ALIASES[provider.id] = provider.id;
  PROVIDER_ALIASES[provider.label.toLowerCase()] = provider.id;
}

/* ------------------------------------------------------------------------
   3. Validation helpers
   ------------------------------------------------------------------------ */

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function assertPlainObject(value, message) {
  if (!isPlainObject(value)) throw new Error(message);
}

function normalizeProviderValue(value) {
  if (typeof value !== "string") return value;
  const key = value.trim().toLowerCase();
  return Object.hasOwn(PROVIDER_ALIASES, key) ? PROVIDER_ALIASES[key] : value;
}

function normalizeIncomingSettings(settings) {
  if (!isPlainObject(settings)) return settings;
  const normalized = { ...settings };
  for (const key of ["provider", "fallbackProvider"]) {
    if (normalized[key] !== undefined) normalized[key] = normalizeProviderValue(normalized[key]);
  }
  return normalized;
}

// Returns a copy of saved settings with removed provider ids (ollama, lmstudio) replaced,
// so old settings files still load instead of failing validation.
function migrateLegacyProviders(raw) {
  const migrated = { ...raw };
  for (const key of ["provider", "fallbackProvider"]) {
    const value = migrated[key];
    if (typeof value === "string" && Object.hasOwn(LEGACY_PROVIDER_IDS, value)) {
      migrated[key] = LEGACY_PROVIDER_IDS[value];
    }
  }
  return migrated;
}

// Which key slot a provider uses. "openai-compatible" and "custom" share one slot.
function providerKeySlot(providerId) {
  return getProvider(providerId || "groq").id;
}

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

function readTextPreference(settings, key, fallback = "", maxLength = MAX_CUSTOM_PERSONALITY_LENGTH) {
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
  if (salt.length !== PIN_SALT_BYTES || hash.length !== PIN_HASH_BYTES) {
    throw new Error("The saved app lock PIN has an invalid format.");
  }
  return true;
}

function hashPin(pin, salt) {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(pin, salt, PIN_ITERATIONS, PIN_HASH_BYTES, "sha256", (error, hash) => {
      if (error) reject(new Error(`Could not process the app lock PIN: ${error.message}`, { cause: error }));
      else resolve(hash);
    });
  });
}

// A changed provider URL must be a public https address. A value that is already saved is left
// alone so an old setting can never block unrelated settings from being saved.
function checkBaseUrlChange(incoming, savedValue, label) {
  if (incoming === undefined || incoming === "") return;
  const trimmed = typeof incoming === "string" ? incoming.trim() : "";
  if (!trimmed || trimmed === (typeof savedValue === "string" ? savedValue.trim() : "")) return;
  try {
    normalizeBaseUrl(trimmed);
  } catch (error) {
    throw new Error(`${label} is not valid: ${error.message}`, { cause: error });
  }
}

function isValidMessage(message) {
  return Boolean(message) && MESSAGE_ROLES.has(message.role) && typeof message.content === "string";
}

function isValidConversation(item) {
  return Boolean(item) &&
    typeof item.id === "string" &&
    typeof item.title === "string" &&
    Array.isArray(item.messages) &&
    item.messages.every(isValidMessage);
}

function assertValidConversations(history, message) {
  if (!history.every(isValidConversation)) throw new Error(message);
}

/* ------------------------------------------------------------------------
   4. File helpers (atomic, serialized writes)
   ------------------------------------------------------------------------ */

const pendingWrites = new Map();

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

// Runs operations on the same file one at a time, in order.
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

/* ------------------------------------------------------------------------
   5. Storage factory
   ------------------------------------------------------------------------ */

function createStorage({
  userDataPath,
  safeStorage,
  getShortcutDefaults: readShortcutDefaults = () => ({
    createDesktopShortcut: true,
    createStartMenuShortcut: true
  })
}) {
  // The shortcut defaults hit the file system (synchronously) and are only needed when a
  // setting has never been saved, so compute them once instead of on every readSettings().
  let shortcutDefaultsCache = null;
  const getShortcutDefaults = () => (shortcutDefaultsCache ??= readShortcutDefaults());

  const settingsFile = () => path.join(userDataPath(), "settings.json");
  const historyFile = () => path.join(userDataPath(), "history.json");
  const pluginSettingsFile = () => path.join(userDataPath(), "plugin-settings.json");
  const updateResultFile = () => path.join(userDataPath(), "update-result.json");

  // ---- Secrets (Windows secure storage) -----------------------------------

  function encryptSecret(text, { unavailable, failure }) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error(unavailable);
    try {
      return safeStorage.encryptString(text).toString("base64");
    } catch (error) {
      throw new Error(`${failure}: ${error.message}`, { cause: error });
    }
  }

  function decryptSecret(encoded, { unavailable, failure }) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error(unavailable);
    try {
      return safeStorage.decryptString(Buffer.from(encoded, "base64"));
    } catch (error) {
      throw new Error(failure, { cause: error });
    }
  }

  const API_KEY_MESSAGES = {
    readUnavailable: "Windows secure storage is unavailable; the saved API key cannot be read.",
    readFailure: "The saved API key could not be decrypted.",
    saveUnavailable: "Windows secure storage is unavailable. Your API key was not saved.",
    saveFailure: "The API key could not be encrypted"
  };

  const MEMORY_MESSAGES = {
    readUnavailable: "Windows secure storage is unavailable; saved AI memory cannot be read.",
    updateUnavailable: "Windows secure storage is unavailable; saved AI memory cannot be updated.",
    readFailure: "Saved AI memory could not be decrypted.",
    saveUnavailable: "Windows secure storage is unavailable. AI memory was not saved.",
    saveFailure: "AI memory could not be encrypted"
  };

  // Returns { providerId: encryptedKey } from saved settings. A key saved by an older version
  // (a single "encryptedKey") is assigned to the provider that was selected at the time,
  // so nobody loses their key and it is never reused for a different provider.
  function readEncryptedKeys(raw) {
    const keys = {};
    if (raw.encryptedKeys !== undefined) {
      if (!isPlainObject(raw.encryptedKeys)) {
        throw new Error("The saved API keys have an invalid format.");
      }
      for (const [slot, value] of Object.entries(raw.encryptedKeys)) {
        if (typeof value !== "string") throw new Error("The saved API keys have an invalid format.");
        if (value && KEY_SLOTS.has(slot)) keys[slot] = value;
      }
    }
    if (raw.encryptedKey !== undefined && raw.encryptedKey !== "") {
      if (typeof raw.encryptedKey !== "string") {
        throw new Error("The saved API key has an invalid format.");
      }
      const owner = providerKeySlot(raw.provider);
      if (!keys[owner]) keys[owner] = raw.encryptedKey;
    }
    return keys;
  }

  function decryptApiKey(encryptedKeys, slot) {
    if (!slot || !encryptedKeys[slot]) return "";
    return decryptSecret(encryptedKeys[slot], {
      unavailable: API_KEY_MESSAGES.readUnavailable,
      failure: API_KEY_MESSAGES.readFailure
    });
  }

  async function readSettingsObject() {
    const raw = await readJsonAfterPendingWrite(settingsFile(), {});
    assertPlainObject(raw, "Saved settings have an invalid format.");
    return raw;
  }

  // ---- Plugin settings ----------------------------------------------------

  async function readPluginSettings() {
    const raw = await readJsonAfterPendingWrite(pluginSettingsFile(), {});
    assertPlainObject(raw, "Saved plugin settings have an invalid format.");
    const duckDuckGoSearchEnabled = raw.duckDuckGoSearchEnabled ?? false;
    if (typeof duckDuckGoSearchEnabled !== "boolean") {
      throw new Error("The DuckDuckGo Search setting has an invalid format.");
    }
    return { duckDuckGoSearchEnabled };
  }

  function savePluginSettings(settings) {
    assertPlainObject(settings, "Plugin settings must be provided as an object.");
    if (settings.duckDuckGoSearchEnabled !== undefined &&
      typeof settings.duckDuckGoSearchEnabled !== "boolean") {
      throw new Error("The DuckDuckGo Search setting must be a boolean.");
    }
    const file = pluginSettingsFile();
    return serializeFile(file, async () => {
      const current = await readJson(file, {});
      assertPlainObject(current, "Saved plugin settings have an invalid format and were not changed.");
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

  // ---- App settings -------------------------------------------------------

  async function readSettings() {
    const raw = migrateLegacyProviders(await readSettingsObject());
    const booleanDefaults = getBooleanDefaults(getShortcutDefaults());

    const booleans = {};
    for (const [key, fallback] of Object.entries(booleanDefaults)) {
      booleans[key] = readBooleanPreference(raw, key, fallback);
    }

    const enums = {};
    for (const [key, { allowed, fallback }] of Object.entries(ENUM_PREFERENCES)) {
      enums[key] = readEnumPreference(raw, key, allowed, fallback);
    }

    const customPersonality = readTextPreference(raw, "customPersonality");
    const theme = raw.theme === undefined ? "dark" : raw.theme;
    if (typeof theme !== "string" || !THEME_MODES.has(theme)) {
      throw new Error("The saved color theme setting has an invalid format.");
    }

    const hasAppLockPin = validPinRecord(raw);
    if (booleans.appLockEnabled && !hasAppLockPin) {
      throw new Error("App lock is enabled but no valid PIN is saved.");
    }

    // One key per provider. Only the keys the chat actually needs are decrypted.
    const encryptedKeys = readEncryptedKeys(raw);
    const primarySlot = providerKeySlot(enums.provider);
    const fallbackSlot = enums.fallbackProvider ? providerKeySlot(enums.fallbackProvider) : "";
    const apiKey = decryptApiKey(encryptedKeys, primarySlot);
    const fallbackApiKey = fallbackSlot && fallbackSlot !== primarySlot
      ? decryptApiKey(encryptedKeys, fallbackSlot)
      : apiKey;

    let aiMemory = "";
    if (raw.encryptedMemory !== undefined) {
      if (typeof raw.encryptedMemory !== "string") {
        throw new Error("The saved AI memory has an invalid format.");
      }
      if (raw.encryptedMemory) {
        aiMemory = decryptSecret(raw.encryptedMemory, {
          unavailable: MEMORY_MESSAGES.readUnavailable,
          failure: MEMORY_MESSAGES.readFailure
        });
      }
    }

    return {
      apiKey,
      fallbackApiKey,
      apiKeyProviders: Object.keys(encryptedKeys),
      model: typeof raw.model === "string" && raw.model.trim() ? raw.model : DEFAULT_MODEL,
      baseUrl: typeof raw.baseUrl === "string" && raw.baseUrl.trim() ? raw.baseUrl.trim() : BASE_URL,
      ...booleans,
      ...enums,
      hasAppLockPin,
      customPersonality,
      aiMemory,
      theme,
      fallbackBaseUrl: typeof raw.fallbackBaseUrl === "string" ? raw.fallbackBaseUrl.trim() : "",
      fallbackModel: typeof raw.fallbackModel === "string" ? raw.fallbackModel.trim() : ""
    };
  }

  function validateIncomingSettings(settings) {
    assertPlainObject(settings, "Settings must be provided as an object.");
    for (const key of ["apiKey", "fallbackApiKey"]) {
      if (settings[key] !== undefined && typeof settings[key] !== "string") {
        throw new Error("The API key must be text.");
      }
      cleanApiKey(settings[key] || ""); // rejects spaces, control characters and oversized values
    }
    for (const key of ["clearApiKey", "clearFallbackApiKey"]) {
      if (settings[key] !== undefined && typeof settings[key] !== "boolean") {
        throw new Error("Clearing an API key must be a boolean.");
      }
    }
    if (settings.aiMemory !== undefined && typeof settings.aiMemory !== "string") {
      throw new Error("AI memory must be text.");
    }
    if (settings.aiMemory?.length > MAX_AI_MEMORY_LENGTH) {
      throw new Error(`AI memory must be ${MAX_AI_MEMORY_LENGTH} characters or fewer.`);
    }
    if (settings.customPersonality !== undefined &&
      (typeof settings.customPersonality !== "string" ||
        settings.customPersonality.length > MAX_CUSTOM_PERSONALITY_LENGTH)) {
      throw new Error(`Custom response personality must be ${MAX_CUSTOM_PERSONALITY_LENGTH} characters or fewer.`);
    }
    for (const [key, { allowed }] of Object.entries(ENUM_PREFERENCES)) {
      if (settings[key] === undefined) continue;
      const value = key === "historyRetention" ? String(settings[key]) : settings[key];
      if (!allowed.has(value)) {
        throw new Error(ENUM_SAVE_ERRORS[key] || `The ${key} setting has an invalid value.`);
      }
    }
    if (settings.appLockPin !== undefined && settings.appLockPin !== "" &&
      (typeof settings.appLockPin !== "string" || !PIN_PATTERN.test(settings.appLockPin))) {
      throw new Error("The app lock PIN must contain 4 to 6 numbers.");
    }
    for (const [key, label] of Object.entries(BOOLEAN_PREFERENCE_LABELS)) {
      if (settings[key] !== undefined && typeof settings[key] !== "boolean") {
        throw new Error(`The ${label} setting must be a boolean.`);
      }
    }
    if (settings.theme !== undefined && !THEME_MODES.has(settings.theme)) {
      throw new Error("The color theme setting must be dark, light, or system.");
    }
    if (settings.baseUrl !== undefined && typeof settings.baseUrl !== "string") {
      throw new Error("The AI provider base URL must be text.");
    }
    if (settings.fallbackBaseUrl !== undefined && typeof settings.fallbackBaseUrl !== "string") {
      throw new Error("The fallback base URL must be text.");
    }
    // The URL contents are checked in saveSettings, against the value that is already saved.
  }

  function validateCurrentSettings(current) {
    assertPlainObject(current, "Saved settings have an invalid format and were not changed.");
    for (const [key, label] of Object.entries(BOOLEAN_PREFERENCE_LABELS)) {
      if (current[key] !== undefined && typeof current[key] !== "boolean") {
        throw new Error(`The saved ${label} setting has an invalid format and was not changed.`);
      }
    }
    if (current.encryptedMemory !== undefined && typeof current.encryptedMemory !== "string") {
      throw new Error("Saved AI memory has an invalid format and settings were not changed.");
    }
    for (const [key, { allowed, fallback }] of Object.entries(ENUM_PREFERENCES)) {
      readEnumPreference(current, key, allowed, fallback);
    }
    readTextPreference(current, "customPersonality");
    if (current.theme !== undefined && !THEME_MODES.has(current.theme)) {
      throw new Error("The saved color theme setting has an invalid format and was not changed.");
    }
    return validPinRecord(current);
  }

  async function saveSettings(incomingSettings) {
    const settings = normalizeIncomingSettings(incomingSettings);
    validateIncomingSettings(settings);

    const file = settingsFile();

    return serializeFile(file, async () => {
      const savedRaw = await readJson(file, {});
      assertPlainObject(savedRaw, "Saved settings have an invalid format and were not changed.");
      const current = migrateLegacyProviders(savedRaw);
      const currentHasAppLockPin = validateCurrentSettings(current);

      checkBaseUrlChange(settings.baseUrl, current.baseUrl, "The AI provider base URL");
      checkBaseUrlChange(settings.fallbackBaseUrl, current.fallbackBaseUrl, "The fallback base URL");

      const booleanDefaults = getBooleanDefaults(getShortcutDefaults());
      const next = {
        model: typeof settings.model === "string" && settings.model.trim()
          ? settings.model.trim()
          : DEFAULT_MODEL,
        baseUrl: typeof settings.baseUrl === "string" && settings.baseUrl.trim()
          ? settings.baseUrl.trim()
          : BASE_URL,
        fallbackBaseUrl: typeof settings.fallbackBaseUrl === "string" ? settings.fallbackBaseUrl.trim() : "",
        fallbackModel: typeof settings.fallbackModel === "string" ? settings.fallbackModel.trim() : ""
      };
      for (const [key, fallback] of Object.entries(booleanDefaults)) {
        next[key] = settings[key] ?? current[key] ?? fallback;
      }
      for (const [key, { fallback }] of Object.entries(ENUM_PREFERENCES)) {
        next[key] = settings[key] ?? current[key] ?? fallback;
      }
      next.historyRetention = String(next.historyRetention);
      next.customPersonality = settings.customPersonality?.trim() ?? current.customPersonality ?? "";
      next.theme = settings.theme ?? current.theme ?? "dark";

      // API keys: one per provider, so switching providers never reuses another provider's key.
      // A key saved by an older version is moved onto the provider it belonged to.
      const keys = readEncryptedKeys(current);
      const primarySlot = providerKeySlot(next.provider);
      const fallbackSlot = next.fallbackProvider ? providerKeySlot(next.fallbackProvider) : "";
      const applyKey = (slot, plainKey, clear) => {
        if (clear) delete keys[slot];
        const cleaned = cleanApiKey(plainKey || "");
        if (cleaned) {
          keys[slot] = encryptSecret(cleaned, {
            unavailable: API_KEY_MESSAGES.saveUnavailable,
            failure: API_KEY_MESSAGES.saveFailure
          });
        }
      };
      applyKey(primarySlot, settings.apiKey, settings.clearApiKey === true);
      if (fallbackSlot && fallbackSlot !== primarySlot) {
        applyKey(fallbackSlot, settings.fallbackApiKey, settings.clearFallbackApiKey === true);
      }
      if (Object.keys(keys).length) next.encryptedKeys = keys;

      // App lock PIN
      const appLockPin = settings.appLockPin || "";
      if (next.appLockEnabled) {
        if (appLockPin) {
          const salt = crypto.randomBytes(PIN_SALT_BYTES);
          next.appLockSalt = salt.toString("base64");
          next.appLockHash = (await hashPin(appLockPin, salt)).toString("base64");
        } else if (currentHasAppLockPin) {
          next.appLockSalt = current.appLockSalt;
          next.appLockHash = current.appLockHash;
        } else {
          throw new Error("Enter a 4–6 digit PIN before enabling the app lock.");
        }
      }

      // AI memory
      let aiMemory = settings.aiMemory?.trim();
      if (aiMemory === undefined && current.encryptedMemory) {
        aiMemory = decryptSecret(current.encryptedMemory, {
          unavailable: MEMORY_MESSAGES.updateUnavailable,
          failure: MEMORY_MESSAGES.readFailure
        });
      }
      if (aiMemory) {
        next.encryptedMemory = encryptSecret(aiMemory, {
          unavailable: MEMORY_MESSAGES.saveUnavailable,
          failure: MEMORY_MESSAGES.saveFailure
        });
      } else if (settings.aiMemory === undefined && current.encryptedMemory) {
        next.encryptedMemory = current.encryptedMemory;
      }

      await writeJsonAtomically(file, next);

      const summary = {
        model: next.model,
        hasApiKey: Boolean(keys[primarySlot]),
        fallbackHasApiKey: Boolean(fallbackSlot && keys[fallbackSlot]),
        apiKeyProviders: Object.keys(keys),
        hasAppLockPin: Boolean(next.appLockHash),
        customPersonality: next.customPersonality,
        aiMemory: aiMemory || "",
        theme: next.theme
      };
      for (const key of Object.keys(booleanDefaults)) summary[key] = next[key];
      for (const key of Object.keys(ENUM_PREFERENCES)) summary[key] = next[key];
      return summary;
    });
  }

  // ---- App lock -----------------------------------------------------------

  async function verifyAppLockPin(pin) {
    if (typeof pin !== "string" || !PIN_PATTERN.test(pin)) return false;
    const raw = await readSettingsObject();
    if (!raw.appLockEnabled || !validPinRecord(raw)) return false;
    const salt = Buffer.from(raw.appLockSalt, "base64");
    const expected = Buffer.from(raw.appLockHash, "base64");
    const actual = await hashPin(pin, salt);
    return crypto.timingSafeEqual(actual, expected);
  }

  async function getAppLockRecord() {
    const raw = await readSettingsObject();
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
      assertPlainObject(current, "Saved settings have an invalid format and were not changed.");
      delete current.appLockSalt;
      delete current.appLockHash;
      if (record) {
        current.appLockSalt = record.salt;
        current.appLockHash = record.hash;
      }
      await writeJsonAtomically(file, current);
    });
  }

  // ---- Chat history -------------------------------------------------------

  async function loadHistory({ retentionDays = "off" } = {}) {
    const history = await readJsonAfterPendingWrite(historyFile(), []);
    if (!Array.isArray(history)) throw new Error("Saved chat history has an invalid format.");
    if (history.length === 0) return [];

    // Migrate the old flat message list into a single conversation.
    if (history.every(isValidMessage)) {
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

    assertValidConversations(history, "Saved conversations have an invalid format.");

    if (retentionDays !== "off") {
      const cutoff = Date.now() - Number(retentionDays) * MS_PER_DAY;
      const retained = history.filter(chat => {
        const timestamp = Date.parse(chat.updatedAt || chat.createdAt || "");
        return !Number.isFinite(timestamp) || timestamp >= cutoff;
      });
      if (retained.length !== history.length) {
        await writeJson(historyFile(), retained);
      }
      return retained.slice(-MAX_SAVED_CONVERSATIONS);
    }
    return history.slice(-MAX_SAVED_CONVERSATIONS);
  }

  async function saveHistory(history) {
    if (!Array.isArray(history)) throw new Error("Chat history must be provided as a list.");
    assertValidConversations(history, "Every saved conversation must have an ID, title, and valid messages.");
    await writeJson(historyFile(), history.slice(-MAX_SAVED_CONVERSATIONS));
    return true;
  }

  function clearHistory() {
    return writeJson(historyFile(), []);
  }

  // ---- Local data info ----------------------------------------------------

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

  // ---- Update results -----------------------------------------------------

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
    if (typeof result !== "object" || !["pending", "failed"].includes(result.status)) {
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

    if (currentVersion === result.targetVersion) {
      return {
        type: "success",
        title: "Personal AI has officially updated!",
        message: `You are now running version ${currentVersion}.`
      };
    }

    return {
      type: "failure",
      title: "Personal AI failed to update",
      message: `The update to version ${result.targetVersion} did not finish. Personal AI is still on version ${currentVersion}.`
    };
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

/* ------------------------------------------------------------------------
   6. Exports
   ------------------------------------------------------------------------ */

module.exports = { createStorage, DEFAULT_MODEL };