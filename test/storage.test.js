const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createStorage, DEFAULT_MODEL } = require("../src/storage");

function createTestStorage(t, available = true) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "personal-ai-storage-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const safeStorage = {
    isEncryptionAvailable: () => available,
    encryptString: value => Buffer.from(`encrypted:${value}`),
    decryptString: value => {
      const text = value.toString();
      if (!text.startsWith("encrypted:")) throw new Error("Invalid encrypted value");
      return text.slice("encrypted:".length);
    }
  };
  return { storage: createStorage({ userDataPath: () => directory, safeStorage }), directory };
}

test("settings and encrypted API key survive a new storage instance", t => {
  const { storage, directory } = createTestStorage(t);
  storage.saveSettings({ apiKey: "  secret-key  ", model: "  vendor/model  " });

  const saved = JSON.parse(fs.readFileSync(path.join(directory, "settings.json"), "utf8"));
  assert.equal(saved.encryptedKey, Buffer.from("encrypted:secret-key").toString("base64"));
  assert.equal(saved.model, "vendor/model");
  assert.equal(JSON.stringify(saved).includes("secret-key"), false);

  const reopened = createStorage({
    userDataPath: () => directory,
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: value => Buffer.from(`encrypted:${value}`),
      decryptString: value => {
        const text = value.toString();
        if (!text.startsWith("encrypted:")) throw new Error("Invalid encrypted value");
        return text.slice("encrypted:".length);
      }
    }
  });
  assert.deepEqual(reopened.readSettings(), {
    apiKey: "secret-key",
    model: "vendor/model",
    baseUrl: "https://api.groq.com/openai/v1"
  });
});

test("blank key preserves the existing encrypted key while updating the model", t => {
  const { storage } = createTestStorage(t);
  storage.saveSettings({ apiKey: "secret-key", model: "vendor/first" });
  storage.saveSettings({ apiKey: "   ", model: "vendor/second" });

  assert.deepEqual(storage.readSettings(), {
    apiKey: "secret-key",
    model: "vendor/second",
    baseUrl: "https://api.groq.com/openai/v1"
  });
});

test("unavailable secure storage and corrupt settings fail without overwriting data", t => {
  const unavailable = createTestStorage(t, false);
  assert.throws(
    () => unavailable.storage.saveSettings({ apiKey: "secret-key", model: "vendor/model" }),
    /secure storage is unavailable/
  );
  assert.equal(fs.existsSync(path.join(unavailable.directory, "settings.json")), false);

  const corrupt = createTestStorage(t);
  const settingsFile = path.join(corrupt.directory, "settings.json");
  fs.writeFileSync(settingsFile, "{broken", "utf8");
  assert.throws(
    () => corrupt.storage.saveSettings({ apiKey: "", model: "vendor/model" }),
    /invalid JSON/
  );
  assert.equal(fs.readFileSync(settingsFile, "utf8"), "{broken");
});

test("empty model uses the default model", t => {
  const { storage } = createTestStorage(t);
  assert.equal(storage.saveSettings({ apiKey: "", model: " " }).model, DEFAULT_MODEL);
  assert.equal(storage.readSettings().model, DEFAULT_MODEL);
});
