const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createStorage, DEFAULT_MODEL } = require("../src/storage");

function createTestStorage(t, available = true, shortcutDefaults = {
  createDesktopShortcut: true,
  createStartMenuShortcut: true
}) {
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
  return {
    storage: createStorage({
      userDataPath: () => directory,
      safeStorage,
      getShortcutDefaults: () => shortcutDefaults
    }),
    directory,
    safeStorage
  };
}

test("settings and encrypted API key survive a new storage instance", async t => {
  const { storage, directory } = createTestStorage(t);
  await storage.saveSettings({ apiKey: "  secret-key  ", model: "  vendor/model  " });

  const saved = JSON.parse(await fs.promises.readFile(path.join(directory, "settings.json"), "utf8"));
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
  assert.deepEqual(await reopened.readSettings(), {
    apiKey: "secret-key",
    model: "vendor/model",
    baseUrl: "https://api.groq.com/openai/v1",
    autoRelaunchAfterUpdate: true,
    familyFriendlyMode: true,
    useHardwareAcceleration: true,
    launchOnStartup: false,
    autoCheckForUpdates: true,
    confirmBeforeClosing: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    language: "en",
    responseLength: "balanced",
    responsePersonality: "friendly",
    customPersonality: "",
    aiMemoryEnabled: false,
    aiMemory: "",
    saveChatHistory: true,
    historyRetention: "off",
    appLockEnabled: false,
    hasAppLockPin: false,
    confirmDestructiveActions: true,
    compactInterface: false,
    animationsEnabled: true,
    reduceMotion: false,
    accentColor: "rose",
    provider: "groq",
    fallbackProvider: "",
    fallbackBaseUrl: "",
    fallbackModel: "",
    theme: "dark"
  });
});

test("blank key preserves the existing encrypted key while updating the model", async t => {
  const { storage } = createTestStorage(t);
  await storage.saveSettings({ apiKey: "secret-key", model: "vendor/first" });
  await storage.saveSettings({ apiKey: "   ", model: "vendor/second" });

  assert.deepEqual(await storage.readSettings(), {
    apiKey: "secret-key",
    model: "vendor/second",
    baseUrl: "https://api.groq.com/openai/v1",
    autoRelaunchAfterUpdate: true,
    familyFriendlyMode: true,
    useHardwareAcceleration: true,
    launchOnStartup: false,
    autoCheckForUpdates: true,
    confirmBeforeClosing: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    language: "en",
    responseLength: "balanced",
    responsePersonality: "friendly",
    customPersonality: "",
    aiMemoryEnabled: false,
    aiMemory: "",
    saveChatHistory: true,
    historyRetention: "off",
    appLockEnabled: false,
    hasAppLockPin: false,
    confirmDestructiveActions: true,
    compactInterface: false,
    animationsEnabled: true,
    reduceMotion: false,
    accentColor: "rose",
    provider: "groq",
    fallbackProvider: "",
    fallbackBaseUrl: "",
    fallbackModel: "",
    theme: "dark"
  });
});

test("overlapping settings saves preserve a newly saved key", async t => {
  const { storage } = createTestStorage(t);
  const saveKey = storage.saveSettings({ apiKey: "secret-key", model: "vendor/first" });
  const updateModel = storage.saveSettings({ apiKey: "", model: "vendor/second" });

  await Promise.all([saveKey, updateModel]);
  assert.deepEqual(await storage.readSettings(), {
    apiKey: "secret-key",
    model: "vendor/second",
    baseUrl: "https://api.groq.com/openai/v1",
    autoRelaunchAfterUpdate: true,
    familyFriendlyMode: true,
    useHardwareAcceleration: true,
    launchOnStartup: false,
    autoCheckForUpdates: true,
    confirmBeforeClosing: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    language: "en",
    responseLength: "balanced",
    responsePersonality: "friendly",
    customPersonality: "",
    aiMemoryEnabled: false,
    aiMemory: "",
    saveChatHistory: true,
    historyRetention: "off",
    appLockEnabled: false,
    hasAppLockPin: false,
    confirmDestructiveActions: true,
    compactInterface: false,
    animationsEnabled: true,
    reduceMotion: false,
    accentColor: "rose",
    provider: "groq",
    fallbackProvider: "",
    fallbackBaseUrl: "",
    fallbackModel: "",
    theme: "dark"
  });
});

test("unavailable secure storage and corrupt settings fail without overwriting data", async t => {
  const unavailable = createTestStorage(t, false);
  await assert.rejects(
    unavailable.storage.saveSettings({ apiKey: "secret-key", model: "vendor/model" }),
    /secure storage is unavailable/
  );
  assert.equal(fs.existsSync(path.join(unavailable.directory, "settings.json")), false);

  const corrupt = createTestStorage(t);
  const settingsFile = path.join(corrupt.directory, "settings.json");
  fs.writeFileSync(settingsFile, "{broken", "utf8");
  await assert.rejects(
    corrupt.storage.saveSettings({ apiKey: "", model: "vendor/model" }),
    /invalid JSON/
  );
  assert.equal(fs.readFileSync(settingsFile, "utf8"), "{broken");
});

test("empty model uses the default model", async t => {
  const { storage } = createTestStorage(t);
  assert.equal((await storage.saveSettings({ apiKey: "", model: " " })).model, DEFAULT_MODEL);
  assert.equal((await storage.readSettings()).model, DEFAULT_MODEL);
  assert.equal((await storage.readSettings()).autoRelaunchAfterUpdate, true);
});

test("update relaunch defaults on for old settings and can be saved off", async t => {
  const { storage, directory } = createTestStorage(t);
  const settingsFile = path.join(directory, "settings.json");
  fs.writeFileSync(settingsFile, JSON.stringify({ model: "vendor/model" }), "utf8");

  assert.equal((await storage.readSettings()).autoRelaunchAfterUpdate, true);
  await storage.saveSettings({
    apiKey: "",
    model: "vendor/model",
    autoRelaunchAfterUpdate: false
  });
  assert.equal((await storage.readSettings()).autoRelaunchAfterUpdate, false);
  assert.equal(JSON.parse(fs.readFileSync(settingsFile, "utf8")).autoRelaunchAfterUpdate, false);
});

test("safety and graphics preferences default on and persist when changed", async t => {
  const { storage } = createTestStorage(t);
  const defaults = await storage.readSettings();
  assert.equal(defaults.familyFriendlyMode, true);
  assert.equal(defaults.useHardwareAcceleration, true);
  await storage.saveSettings({
    apiKey: "",
    familyFriendlyMode: false,
    useHardwareAcceleration: false
  });
  const settings = await storage.readSettings();
  assert.equal(settings.familyFriendlyMode, false);
  assert.equal(settings.useHardwareAcceleration, false);
});

test("theme defaults to dark and persists system and light modes", async t => {
  const { storage } = createTestStorage(t);
  assert.equal((await storage.readSettings()).theme, "dark");
  await storage.saveSettings({ apiKey: "", theme: "system" });
  assert.equal((await storage.readSettings()).theme, "system");
  await storage.saveSettings({ apiKey: "", theme: "light" });
  await storage.saveSettings({ apiKey: "", model: "vendor/model" });
  assert.equal((await storage.readSettings()).theme, "light");
});

test("privacy and appearance preferences validate and persist", async t => {
  const { storage } = createTestStorage(t);
  await storage.saveSettings({
    apiKey: "",
    saveChatHistory: false,
    historyRetention: "30",
    confirmDestructiveActions: false,
    compactInterface: true,
    animationsEnabled: false,
    reduceMotion: true,
    accentColor: "blue"
  });
  const settings = await storage.readSettings();
  assert.equal(settings.saveChatHistory, false);
  assert.equal(settings.historyRetention, "30");
  assert.equal(settings.confirmDestructiveActions, false);
  assert.equal(settings.compactInterface, true);
  assert.equal(settings.animationsEnabled, false);
  assert.equal(settings.reduceMotion, true);
  assert.equal(settings.accentColor, "blue");
  await assert.rejects(storage.saveSettings({ accentColor: "orange" }), /accent color is not supported/);
  await assert.rejects(storage.saveSettings({ historyRetention: "14" }), /retention must be off, 7, 30, 90, or 365/);
});

test("app lock hashes PINs, verifies them, and restores the previous PIN on rollback", async t => {
  const { storage, directory } = createTestStorage(t);
  await storage.saveSettings({ apiKey: "", appLockEnabled: true, appLockPin: "2468" });
  const previousRecord = await storage.getAppLockRecord();
  const saved = JSON.parse(fs.readFileSync(path.join(directory, "settings.json"), "utf8"));
  assert.equal(JSON.stringify(saved).includes("2468"), false);
  assert.equal(await storage.verifyAppLockPin("2468"), true);
  assert.equal(await storage.verifyAppLockPin("1357"), false);
  assert.equal(await storage.verifyAppLockPin("12x4"), false);

  await storage.saveSettings({ apiKey: "", appLockEnabled: true, appLockPin: "1357" });
  await storage.restoreAppLockRecord(previousRecord);
  assert.equal(await storage.verifyAppLockPin("2468"), true);
  assert.equal(await storage.verifyAppLockPin("1357"), false);

  await storage.saveSettings({ apiKey: "", appLockEnabled: false });
  assert.equal(await storage.verifyAppLockPin("2468"), false);
  assert.equal(await storage.getAppLockRecord(), null);
});

test("invalid PINs cannot be saved and enabling the lock requires a PIN", async t => {
  const { storage, directory } = createTestStorage(t);
  await assert.rejects(
    storage.saveSettings({ apiKey: "", appLockEnabled: true }),
    /Enter a 4–6 digit PIN/
  );
  await assert.rejects(
    storage.saveSettings({ apiKey: "", appLockPin: "12x4" }),
    /PIN must contain 4 to 6 numbers/
  );
  assert.equal(fs.existsSync(path.join(directory, "settings.json")), false);
});

test("DuckDuckGo plugin settings default off and persist locally", async t => {
  const { storage, directory } = createTestStorage(t);
  assert.deepEqual(await storage.readPluginSettings(), {
    duckDuckGoSearchEnabled: false
  });
  await storage.savePluginSettings({ duckDuckGoSearchEnabled: true });
  assert.deepEqual(await storage.readPluginSettings(), {
    duckDuckGoSearchEnabled: true
  });
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(directory, "plugin-settings.json"), "utf8")),
    { duckDuckGoSearchEnabled: true }
  );
  await storage.clearPluginSettings();
  assert.equal((await storage.readPluginSettings()).duckDuckGoSearchEnabled, false);
  assert.equal(fs.existsSync(path.join(directory, "plugin-settings.json")), false);
});

test("invalid DuckDuckGo plugin settings are rejected without overwriting", async t => {
  const { storage, directory } = createTestStorage(t);
  assert.throws(
    () => storage.savePluginSettings({ duckDuckGoSearchEnabled: "yes" }),
    /must be a boolean/
  );
  assert.equal(fs.existsSync(path.join(directory, "plugin-settings.json")), false);
  const pluginSettingsFile = path.join(directory, "plugin-settings.json");
  fs.writeFileSync(pluginSettingsFile, JSON.stringify({ duckDuckGoSearchEnabled: "yes" }), "utf8");
  await assert.rejects(storage.readPluginSettings(), /setting has an invalid format/);
  await assert.rejects(
    storage.savePluginSettings({ duckDuckGoSearchEnabled: false }),
    /invalid format and was not changed/
  );
});

test("shortcut defaults reflect installer choices and saved preferences survive reopening", async t => {
  const { storage, directory, safeStorage } = createTestStorage(t, true, {
    createDesktopShortcut: false,
    createStartMenuShortcut: true
  });
  fs.writeFileSync(
    path.join(directory, "settings.json"),
    JSON.stringify({ model: "vendor/model" }),
    "utf8"
  );
  const installedSettings = await storage.readSettings();
  assert.equal(installedSettings.createDesktopShortcut, false);
  assert.equal(installedSettings.createStartMenuShortcut, true);

  await storage.saveSettings({
    apiKey: "",
    createDesktopShortcut: true,
    createStartMenuShortcut: false
  });
  const reopened = createStorage({
    userDataPath: () => directory,
    safeStorage,
    getShortcutDefaults: () => ({
      createDesktopShortcut: false,
      createStartMenuShortcut: true
    })
  });
  const savedSettings = await reopened.readSettings();
  assert.equal(savedSettings.createDesktopShortcut, true);
  assert.equal(savedSettings.createStartMenuShortcut, false);
});

test("general and AI preferences default safely and persist", async t => {
  const { storage } = createTestStorage(t);
  const defaults = await storage.readSettings();
  assert.equal(defaults.launchOnStartup, false);
  assert.equal(defaults.autoCheckForUpdates, true);
  assert.equal(defaults.confirmBeforeClosing, false);
  assert.equal(defaults.language, "en");
  assert.equal(defaults.responseLength, "balanced");
  assert.equal(defaults.responsePersonality, "friendly");
  assert.equal(defaults.aiMemoryEnabled, false);

  await storage.saveSettings({
    apiKey: "",
    launchOnStartup: true,
    autoCheckForUpdates: false,
    confirmBeforeClosing: true,
    language: "ja",
    responseLength: "detailed",
    responsePersonality: "custom",
    customPersonality: "Be patient and explain terms simply.",
    aiMemoryEnabled: true
  });
  const settings = await storage.readSettings();
  assert.equal(settings.launchOnStartup, true);
  assert.equal(settings.autoCheckForUpdates, false);
  assert.equal(settings.confirmBeforeClosing, true);
  assert.equal(settings.language, "ja");
  assert.equal(settings.responseLength, "detailed");
  assert.equal(settings.responsePersonality, "custom");
  assert.equal(settings.customPersonality, "Be patient and explain terms simply.");
  assert.equal(settings.aiMemoryEnabled, true);
});

test("AI memory is encrypted at rest, editable, and removable", async t => {
  const { storage, directory } = createTestStorage(t);
  const memory = "Prefers concise explanations.";
  await storage.saveSettings({ apiKey: "", aiMemoryEnabled: true, aiMemory: memory });

  const saved = JSON.parse(fs.readFileSync(path.join(directory, "settings.json"), "utf8"));
  assert.equal(saved.encryptedMemory, Buffer.from(`encrypted:${memory}`).toString("base64"));
  assert.equal(JSON.stringify(saved).includes(memory), false);
  assert.equal((await storage.readSettings()).aiMemory, memory);

  await storage.saveSettings({ apiKey: "", aiMemory: "Prefers examples." });
  assert.equal((await storage.readSettings()).aiMemory, "Prefers examples.");
  await storage.saveSettings({ apiKey: "", aiMemory: "" });
  assert.equal((await storage.readSettings()).aiMemory, "");
  assert.equal("encryptedMemory" in JSON.parse(fs.readFileSync(path.join(directory, "settings.json"), "utf8")), false);
});

test("unsupported language and oversized memory are rejected", async t => {
  const { storage, directory } = createTestStorage(t);
  await assert.rejects(storage.saveSettings({ apiKey: "", language: "xx" }), /language is not supported/);
  await assert.rejects(storage.saveSettings({ apiKey: "", aiMemory: "x".repeat(2001) }), /2000 characters/);
  assert.equal(fs.existsSync(path.join(directory, "settings.json")), false);
});

test("invalid saved theme fails instead of silently choosing a theme", async t => {
  const { storage, directory } = createTestStorage(t);
  const settingsFile = path.join(directory, "settings.json");
  fs.writeFileSync(settingsFile, JSON.stringify({ theme: "sepia" }), "utf8");
  await assert.rejects(storage.readSettings(), /color theme setting has an invalid format/);
  await assert.rejects(storage.saveSettings({ theme: "sepia" }), /must be dark, light, or system/);
});

test("update relaunch setting rejects invalid values without writing", async t => {
  const { storage, directory } = createTestStorage(t);
  await assert.rejects(
    storage.saveSettings({ apiKey: "", autoRelaunchAfterUpdate: "yes" }),
    /must be a boolean/
  );
  assert.equal(fs.existsSync(path.join(directory, "settings.json")), false);
});

test("shortcut settings reject invalid values without writing", async t => {
  const { storage, directory } = createTestStorage(t);
  await assert.rejects(
    storage.saveSettings({ apiKey: "", createDesktopShortcut: "yes" }),
    /desktop shortcut setting must be a boolean/
  );
  assert.equal(fs.existsSync(path.join(directory, "settings.json")), false);
});

test("overlapping history saves are asynchronous and preserve call order", async t => {
  const { storage } = createTestStorage(t);
  const firstSave = storage.saveHistory([{
    id: "first",
    title: "First chat",
    updatedAt: "2026-01-01T00:00:00.000Z",
    messages: [{ role: "user", content: "first" }]
  }]);
  const secondConversation = {
    id: "second",
    title: "Second chat",
    updatedAt: "2026-01-02T00:00:00.000Z",
    messages: [{ role: "user", content: "second" }]
  };
  const secondSave = storage.saveHistory([secondConversation]);

  assert.equal(typeof firstSave.then, "function");
  await Promise.all([firstSave, secondSave]);
  assert.deepEqual(await storage.loadHistory(), [secondConversation]);
});

test("legacy single-conversation history migrates without losing messages", async t => {
  const { storage, directory } = createTestStorage(t);
  const historyFile = path.join(directory, "history.json");
  const messages = [
    { role: "user", content: "Help me learn about stars." },
    { role: "assistant", content: "Stars form in clouds of gas." }
  ];
  fs.writeFileSync(historyFile, JSON.stringify(messages), "utf8");

  const [migrated] = await storage.loadHistory();
  assert.equal(migrated.id, "legacy-conversation");
  assert.equal(migrated.title, "New chat");
  assert.deepEqual(migrated.messages, messages);
  assert.deepEqual(JSON.parse(fs.readFileSync(historyFile, "utf8")), [migrated]);
});

test("history retention prunes old conversations and clearing removes all history", async t => {
  const { storage } = createTestStorage(t);
  const recent = {
    id: "recent",
    title: "Recent",
    updatedAt: new Date().toISOString(),
    messages: [{ role: "user", content: "Recent message" }]
  };
  const old = {
    id: "old",
    title: "Old",
    updatedAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString(),
    messages: [{ role: "user", content: "Old message" }]
  };
  await storage.saveHistory([old, recent]);
  assert.deepEqual(await storage.loadHistory({ retentionDays: "30" }), [recent]);
  await storage.clearHistory();
  assert.deepEqual(await storage.loadHistory(), []);
});

test("update outcome reports successful version change and consumes the marker", async t => {
  const { storage, directory } = createTestStorage(t);
  await storage.recordPendingUpdate("1.0.4", "1.0.5");

  assert.deepEqual(await storage.consumeUpdateResult("1.0.5"), {
    type: "success",
    title: "Personal AI has officially updated!",
    message: "You are now running version 1.0.5."
  });
  assert.equal(fs.existsSync(path.join(directory, "update-result.json")), false);
  assert.equal(await storage.consumeUpdateResult("1.0.5"), null);
});

test("update outcome reports failed install with reason after restart", async t => {
  const { storage } = createTestStorage(t);
  await storage.recordUpdateFailure("1.0.4", "1.0.5", "Installer could not be started.");

  assert.deepEqual(await storage.consumeUpdateResult("1.0.4"), {
    type: "failure",
    title: "Personal AI failed to update",
    message: "Installer could not be started."
  });
});
