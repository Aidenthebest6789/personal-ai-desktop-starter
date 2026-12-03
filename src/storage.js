const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const DEFAULT_MODEL = "openai/gpt-oss-120b";
const BASE_URL = "https://api.groq.com/openai/v1";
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

function createStorage({ userDataPath, safeStorage }) {
  const settingsFile = () => path.join(userDataPath(), "settings.json");
  const historyFile = () => path.join(userDataPath(), "history.json");
  const updateResultFile = () => path.join(userDataPath(), "update-result.json");

  async function readSettings() {
    const raw = await readJsonAfterPendingWrite(settingsFile(), {});
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("Saved settings have an invalid format.");
    }
    const autoRelaunchAfterUpdate = raw.autoRelaunchAfterUpdate === undefined
      ? true
      : raw.autoRelaunchAfterUpdate;
    if (typeof autoRelaunchAfterUpdate !== "boolean") {
      throw new Error("The saved update relaunch setting has an invalid format.");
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
      baseUrl: BASE_URL,
      autoRelaunchAfterUpdate
    };
  }

  async function saveSettings(settings) {
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
      throw new Error("Settings must be provided as an object.");
    }
    if (settings.apiKey !== undefined && typeof settings.apiKey !== "string") {
      throw new Error("The API key must be text.");
    }
    if (settings.autoRelaunchAfterUpdate !== undefined && typeof settings.autoRelaunchAfterUpdate !== "boolean") {
      throw new Error("The update relaunch setting must be a boolean.");
    }

    const file = settingsFile();

    return serializeFile(file, async () => {
      const current = await readJson(file, {});
      if (!current || typeof current !== "object" || Array.isArray(current)) {
        throw new Error("Saved settings have an invalid format and were not changed.");
      }
      if (current.autoRelaunchAfterUpdate !== undefined && typeof current.autoRelaunchAfterUpdate !== "boolean") {
        throw new Error("The saved update relaunch setting has an invalid format and was not changed.");
      }

      const apiKey = (settings.apiKey || "").trim();
      const next = {
        model: typeof settings.model === "string" && settings.model.trim()
          ? settings.model.trim()
          : DEFAULT_MODEL,
        baseUrl: BASE_URL,
        autoRelaunchAfterUpdate: settings.autoRelaunchAfterUpdate === undefined
          ? current.autoRelaunchAfterUpdate ?? true
          : settings.autoRelaunchAfterUpdate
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

      await writeJsonAtomically(file, next);
      return {
        model: next.model,
        hasApiKey: Boolean(next.encryptedKey),
        autoRelaunchAfterUpdate: next.autoRelaunchAfterUpdate
      };
    });
  }

  async function loadHistory() {
    const history = await readJsonAfterPendingWrite(historyFile(), []);
    if (!Array.isArray(history)) throw new Error("Saved chat history has an invalid format.");
    return history;
  }

  async function saveHistory(history) {
    if (!Array.isArray(history)) throw new Error("Chat history must be provided as a list.");
    await writeJson(historyFile(), history.slice(-100));
    return true;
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
    loadHistory,
    saveHistory,
    recordPendingUpdate,
    recordUpdateFailure,
    consumeUpdateResult
  };
}

module.exports = { createStorage, DEFAULT_MODEL };
