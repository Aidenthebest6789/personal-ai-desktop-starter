const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DEFAULT_MODEL = "openai/gpt-oss-120b";
const BASE_URL = "https://api.groq.com/openai/v1";

function readJson(file, fallback) {
  let contents;
  try {
    contents = fs.readFileSync(file, "utf8");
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

function writeJson(file, value) {
  const directory = path.dirname(file);
  const temporaryFile = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  let descriptor;

  try {
    fs.mkdirSync(directory, { recursive: true });
    descriptor = fs.openSync(temporaryFile, "wx", 0o600);
    fs.writeFileSync(descriptor, JSON.stringify(value, null, 2), "utf8");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporaryFile, file);
  } catch (error) {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    try {
      fs.unlinkSync(temporaryFile);
    } catch (cleanupError) {
      if (cleanupError.code !== "ENOENT") {
        error.cleanupError = cleanupError;
      }
    }
    throw new Error(`Could not save ${path.basename(file)}: ${error.message}`, { cause: error });
  }
}

function createStorage({ userDataPath, safeStorage }) {
  const settingsFile = () => path.join(userDataPath(), "settings.json");
  const historyFile = () => path.join(userDataPath(), "history.json");

  function readSettings() {
    const raw = readJson(settingsFile(), {});
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("Saved settings have an invalid format.");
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

    return {
      apiKey,
      model: typeof raw.model === "string" && raw.model.trim() ? raw.model : DEFAULT_MODEL,
      baseUrl: BASE_URL
    };
  }

  function saveSettings(settings) {
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
      throw new Error("Settings must be provided as an object.");
    }
    if (settings.apiKey !== undefined && typeof settings.apiKey !== "string") {
      throw new Error("The API key must be text.");
    }

    const file = settingsFile();
    const current = readJson(file, {});
    if (!current || typeof current !== "object" || Array.isArray(current)) {
      throw new Error("Saved settings have an invalid format and were not changed.");
    }
    const apiKey = (settings.apiKey || "").trim();
    const next = {
      model: typeof settings.model === "string" && settings.model.trim()
        ? settings.model.trim()
        : DEFAULT_MODEL,
      baseUrl: BASE_URL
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

    writeJson(file, next);
    return { model: next.model, hasApiKey: Boolean(next.encryptedKey) };
  }

  function loadHistory() {
    const history = readJson(historyFile(), []);
    if (!Array.isArray(history)) throw new Error("Saved chat history has an invalid format.");
    return history;
  }

  function saveHistory(history) {
    if (!Array.isArray(history)) throw new Error("Chat history must be provided as a list.");
    writeJson(historyFile(), history.slice(-100));
    return true;
  }

  return { readSettings, saveSettings, loadHistory, saveHistory };
}

module.exports = { createStorage, DEFAULT_MODEL };
