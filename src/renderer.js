const $ = id => document.getElementById(id);
const messagesEl = $("messages");
const promptEl = $("prompt");
const DEFAULT_MODEL = "openai/gpt-oss-120b";
let conversations = [];
let activeConversationId = null;
let conversation = [];
let busy = false;
let savedSettings = null;
let updateAction = null;
let updateCheckTimer = null;
let notificationTimer = null;
let contextMenuConversationId = null;
let contextMenuTrigger = null;
let renamingConversationId = null;
let applicationInitialized = false;
let currentMainView = "assistant";
const systemThemeQuery = window.matchMedia("(prefers-color-scheme: dark)");

function createMessageElement(role, content, isError = false) {
  const row = document.createElement("div");
  row.className = `message ${role}`;
  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = role === "user" ? "Y" : "✦";
  const bubble = document.createElement("div");
  bubble.className = "bubble" + (isError ? " error" : "");
  if (role === "assistant") {
    const linkPattern = /\[([^\]\n]{1,160})\]\((https?:\/\/[^\s)]+)\)/g;
    let offset = 0;
    for (const match of content.matchAll(linkPattern)) {
      bubble.append(document.createTextNode(content.slice(offset, match.index)));
      try {
        const url = new URL(match[2]);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
          throw new Error("Unsupported link URL.");
        }
        const link = document.createElement("a");
        link.href = url.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = match[1];
        bubble.append(link);
      } catch {
        bubble.append(document.createTextNode(match[0]));
      }
      offset = match.index + match[0].length;
    }
    bubble.append(document.createTextNode(content.slice(offset)));
  } else {
    bubble.textContent = content;
  }
  row.append(avatar, bubble);
  return { row, bubble };
}

function addMessage(role, content, isError = false) {
  $("welcome")?.remove();
  const { row, bubble } = createMessageElement(role, content, isError);
  messagesEl.append(row);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return bubble;
}

function renderHistory(items) {
  conversation = items;
  messagesEl.replaceChildren();
  if (!items.length) {
    messagesEl.innerHTML = `<div id="welcome" class="welcome"><div class="welcome-mark">✦</div><h2 data-i18n="welcomeTitle">What can I help you with?</h2><p data-i18n="welcomeDescription">Your private AI workspace. Ask a question, brainstorm an idea, or get help with code.</p><div class="suggestions"><button class="suggestion" data-prompt="Help me plan a new software project.">⌘ <span><b data-i18n="planProject">Plan a project</b><small data-i18n="planProjectDescription">Turn an idea into a plan</small></span></button><button class="suggestion" data-prompt="Explain a programming concept in simple terms.">⌁ <span><b data-i18n="learnSomething">Learn something</b><small data-i18n="learnSomethingDescription">Get a clear explanation</small></span></button><button class="suggestion" data-prompt="Help me debug this code. Ask me to paste it first.">⌘ <span><b data-i18n="debugCode">Debug code</b><small data-i18n="debugCodeDescription">Work through a coding issue</small></span></button><button class="suggestion" data-prompt="Help me brainstorm useful app ideas.">✧ <span><b data-i18n="brainstormIdeas">Brainstorm ideas</b><small data-i18n="brainstormIdeasDescription">Explore possibilities</small></span></button></div></div>`;
    window.applyLocale(savedSettings?.language || "en");
    return;
  }
  const fragment = document.createDocumentFragment();
  items.forEach(message => {
    fragment.append(createMessageElement(message.role, message.content).row);
  });
  messagesEl.append(fragment);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function createConversation() {
  const timestamp = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title: "New chat",
    createdAt: timestamp,
    updatedAt: timestamp,
    messages: []
  };
}

function fallbackConversationTitle(text) {
  const firstLine = text.trim().split(/\r?\n/, 1)[0].replace(/\s+/g, " ");
  if (firstLine.length <= 48) return firstLine || "New chat";
  return `${firstLine.slice(0, 47).trimEnd()}…`;
}

function sortConversationsByRecent(items = conversations) {
  return [...items].sort((a, b) =>
    Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0)
  );
}

function renderConversationList() {
  if (!$("conversationContextMenu").classList.contains("hidden")) {
    closeConversationContextMenu();
  }
  const fragment = document.createDocumentFragment();
  const recent = sortConversationsByRecent();
  recent.forEach(chat => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `conversation-item${chat.id === activeConversationId ? " active" : ""}`;
    button.dataset.conversationId = chat.id;
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.textContent = chat.title || "New chat";
    button.title = button.textContent;
    fragment.append(button);
  });
  $("conversationList").replaceChildren(fragment);
}

function activeConversation() {
  return conversations.find(chat => chat.id === activeConversationId);
}

function syncActiveConversation() {
  const chat = activeConversation();
  if (!chat) return null;
  chat.messages = conversation;
  chat.updatedAt = new Date().toISOString();
  renderConversationList();
  return chat;
}

async function saveConversations() {
  await window.personalAI.saveHistory(conversations);
}

function updateMainViewChrome() {
  const pluginsActive = currentMainView === "plugins";
  $("mainViewTitle").dataset.i18n = pluginsActive ? "plugins" : "assistant";
  $("mainViewEyebrow").dataset.i18n = pluginsActive ? "pluginMarketplace" : "personalWorkspace";
  window.applyLocale(savedSettings?.language || "en");
  $("modelPill").hidden = pluginsActive;
}

function switchMainView(view) {
  currentMainView = view === "plugins" ? "plugins" : "assistant";
  const pluginsActive = currentMainView === "plugins";
  $("chatView").hidden = pluginsActive;
  $("pluginsView").hidden = !pluginsActive;
  $("assistantNav").classList.toggle("active", !pluginsActive);
  $("assistantNav").setAttribute("aria-current", String(!pluginsActive));
  $("pluginsNav").classList.toggle("active", pluginsActive);
  $("pluginsNav").setAttribute("aria-current", String(pluginsActive));
  updateMainViewChrome();
  if (pluginsActive) refreshDuckDuckGoPluginStatus();
}

function renderDuckDuckGoPluginStatus(status) {
  const toggle = $("duckDuckGoPluginToggle");
  const badge = $("duckDuckGoInstallBadge");
  const hint = $("duckDuckGoPluginHint");
  const message = $("duckDuckGoPluginStatus");
  const enabled = Boolean(status.enabled && !status.error);
  toggle.checked = enabled;
  badge.classList.remove("enabled", "error");
  if (status.error) {
    badge.textContent = "Unavailable";
    badge.classList.add("error");
    hint.textContent = "Installation failed. Turn the plugin on to try again.";
    message.textContent = status.error;
  } else if (enabled && status.active) {
    badge.textContent = "Enabled";
    badge.classList.add("enabled");
    hint.textContent = "Installed and active. The assistant can search the web.";
    message.textContent = "DuckDuckGo Search is ready for the assistant to use automatically.";
  } else if (enabled && status.restartRequired) {
    badge.textContent = "Restart required";
    badge.classList.add("enabled");
    hint.textContent = "Installed. Restart Personal AI to activate web search.";
    message.textContent = "The plugin is installed and enabled. Restart Personal AI to activate it.";
  } else if (status.installed) {
    badge.textContent = "Installed · disabled";
    hint.textContent = "Installed locally but disabled; it is not available to the assistant.";
    message.textContent = "The plugin is installed but not available to chats while disabled.";
  } else {
    badge.textContent = "Available";
    hint.textContent = "Not installed. Enabling installs the bundled plugin locally.";
    message.textContent = "The plugin and its required code are bundled with Personal AI; enabling it installs it locally.";
  }
}

async function refreshDuckDuckGoPluginStatus() {
  $("duckDuckGoPluginStatus").textContent = "Checking plugin status…";
  try {
    renderDuckDuckGoPluginStatus(await window.personalAI.getDuckDuckGoPlugin());
  } catch (error) {
    renderDuckDuckGoPluginStatus({
      installed: false,
      enabled: false,
      active: false,
      error: error.message || "Plugin status could not be loaded."
    });
  }
}

function generateConversationTitle(chatId, prompt) {
  const fallbackTitle = fallbackConversationTitle(prompt);
  window.personalAI.generateChatTitle(prompt).then(async title => {
    const chat = conversations.find(item => item.id === chatId);
    if (!chat || !title || (chat.title !== "New chat" && chat.title !== fallbackTitle)) return;
    chat.title = title;
    renderConversationList();
    try {
      await saveConversations();
    } catch (error) {
      console.error("The AI title was generated but could not be saved.", error);
    }
  }).catch(error => {
    console.error("Could not generate an AI conversation title; keeping the prompt-based title.", error);
  });
}

function closeConversationContextMenu(restoreFocus = false) {
  $("conversationContextMenu").classList.add("hidden");
  contextMenuConversationId = null;
  if (contextMenuTrigger?.isConnected) {
    contextMenuTrigger.setAttribute("aria-expanded", "false");
    if (restoreFocus) contextMenuTrigger.focus();
  }
  contextMenuTrigger = null;
}

function showConversationContextMenu(event, button, position) {
  event.preventDefault();
  if (!button) return;
  closeConversationContextMenu();
  if (busy) return;

  const menu = $("conversationContextMenu");
  const rect = button.getBoundingClientRect();
  const x = position?.x ?? event.clientX;
  const y = position?.y ?? event.clientY;
  contextMenuConversationId = button.dataset.conversationId;
  contextMenuTrigger = button;
  button.setAttribute("aria-expanded", "true");
  menu.classList.remove("hidden");
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(Number.isFinite(y) ? y : rect.bottom, window.innerHeight - menu.offsetHeight - 8))}px`;
  menu.querySelector("[data-conversation-action='rename']").focus();
}

function focusConversationListItem(chatId) {
  const buttons = [...$("conversationList").querySelectorAll("[data-conversation-id]")];
  const button = buttons.find(item => item.dataset.conversationId === chatId);
  (button || $("newChat")).focus();
}

function openRenameConversation(chatId) {
  const chat = conversations.find(item => item.id === chatId);
  if (!chat || busy) return;
  renamingConversationId = chat.id;
  $("renameConversationInput").value = chat.title || "New chat";
  $("renameConversationError").textContent = "";
  $("renameConversationModal").classList.remove("hidden");
  $("renameConversationInput").focus();
  $("renameConversationInput").select();
}

function closeRenameConversation() {
  const chatId = renamingConversationId;
  $("renameConversationModal").classList.add("hidden");
  $("renameConversationError").textContent = "";
  renamingConversationId = null;
  if (chatId) focusConversationListItem(chatId);
}

async function deleteConversation(chatId) {
  const chat = conversations.find(item => item.id === chatId);
  if (!chat || busy) return;
  if ((savedSettings?.confirmDestructiveActions ?? true) &&
    !window.confirm(`Delete "${chat.title || "New chat"}"? This cannot be undone.`)) {
    focusConversationListItem(chatId);
    return;
  }

  const previousConversations = conversations;
  const previousConversationId = activeConversationId;
  const previousMessages = conversation;
  const removedActiveConversation = activeConversationId === chatId;
  busy = true;
  $("sendButton").disabled = true;
  conversations = conversations.filter(item => item.id !== chatId);
  if (removedActiveConversation) {
    const replacement = sortConversationsByRecent()[0];
    activeConversationId = replacement?.id || null;
    conversation = replacement?.messages || [];
    renderHistory(conversation);
  }
  renderConversationList();

  try {
    await saveConversations();
  } catch (error) {
    conversations = previousConversations;
    activeConversationId = previousConversationId;
    conversation = previousMessages;
    if (removedActiveConversation) renderHistory(conversation);
    renderConversationList();
    showAppNotification({
      type: "failure",
      title: "Conversation could not be deleted",
      message: error.message || "Check local chat storage and try again."
    });
  } finally {
    busy = false;
    $("sendButton").disabled = false;
  }
  focusConversationListItem(activeConversationId || "");
}

function startNewConversation() {
  const chat = createConversation();
  conversations.push(chat);
  activeConversationId = chat.id;
  conversation = chat.messages;
  renderHistory(conversation);
  renderConversationList();
  promptEl.focus();
  saveConversations().catch(error => {
    showAppNotification({
      type: "failure",
      title: "New chat could not be saved",
      message: error.message || "Check local chat storage and try again."
    });
  });
}

function openConversation(chatId) {
  if (busy) return;
  const chat = conversations.find(item => item.id === chatId);
  if (!chat) return;
  switchMainView("assistant");
  activeConversationId = chat.id;
  renderHistory(chat.messages);
  renderConversationList();
}

function hasUnsavedSettings() {
  if (!savedSettings) return false;
  const model = $("modelInput").value.trim() || DEFAULT_MODEL;
  return model !== savedSettings.model ||
    Boolean($("apiKey").value.trim()) ||
    $("launchOnStartup").checked !== savedSettings.launchOnStartup ||
    $("autoCheckForUpdates").checked !== savedSettings.autoCheckForUpdates ||
    $("confirmBeforeClosing").checked !== savedSettings.confirmBeforeClosing ||
    $("saveChatHistory").checked !== savedSettings.saveChatHistory ||
    $("historyRetention").value !== savedSettings.historyRetention ||
    $("appLockEnabled").checked !== savedSettings.appLockEnabled ||
    Boolean($("appLockPin").value) ||
    $("confirmDestructiveActions").checked !== savedSettings.confirmDestructiveActions ||
    $("compactInterface").checked !== savedSettings.compactInterface ||
    $("animationsEnabled").checked !== savedSettings.animationsEnabled ||
    $("reduceMotion").checked !== savedSettings.reduceMotion ||
    $("language").value !== savedSettings.language ||
    $("responseLength").value !== savedSettings.responseLength ||
    $("responsePersonality").value !== savedSettings.responsePersonality ||
    $("customPersonality").value !== savedSettings.customPersonality ||
    $("aiMemoryEnabled").checked !== savedSettings.aiMemoryEnabled ||
    $("aiMemory").value !== savedSettings.aiMemory ||
    $("autoRelaunchAfterUpdate").checked !== savedSettings.autoRelaunchAfterUpdate ||
    $("familyFriendlyMode").checked !== savedSettings.familyFriendlyMode ||
    $("useHardwareAcceleration").checked !== savedSettings.useHardwareAcceleration ||
    $("createDesktopShortcut").checked !== savedSettings.createDesktopShortcut ||
    $("createStartMenuShortcut").checked !== savedSettings.createStartMenuShortcut ||
    $("themeMode").value !== savedSettings.theme;
}

function updateCustomPersonalityVisibility() {
  const visible = $("responsePersonality").value === "custom";
  $("customPersonalityLabel").hidden = !visible;
  $("customPersonality").hidden = !visible;
}

function updateAppLockPinVisibility() {
  const visible = $("appLockEnabled").checked;
  $("appLockPin").hidden = !visible;
  $("appLockPin").previousElementSibling.hidden = !visible;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function refreshStoredDataInfo() {
  $("storedDataSummary").textContent = "Loading local storage information…";
  try {
    const info = await window.personalAI.getStoredDataInfo();
    $("storedDataSummary").textContent =
      `${info.conversationCount} saved conversations · ${formatBytes(info.totalBytes)} used`;
    $("storedDataPath").textContent = info.directory;
  } catch (error) {
    $("storedDataSummary").textContent =
      error.message || "Local storage information is unavailable.";
  }
}

function selectModel(model) {
  const select = $("modelInput");
  select.querySelector("[data-legacy-model]")?.remove();
  if (![...select.options].some(option => option.value === model)) {
    const option = document.createElement("option");
    option.value = model;
    option.textContent = `Saved model: ${model}`;
    option.dataset.legacyModel = "true";
    select.append(option);
  }
  select.value = model;
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme === "system"
    ? systemThemeQuery.matches ? "dark" : "light"
    : theme;
}

function applyAppearance(settings) {
  applyTheme(settings.theme);
  document.documentElement.dataset.accent = settings.accentColor;
  document.documentElement.dataset.compact = String(settings.compactInterface);
  document.documentElement.dataset.animations = String(settings.animationsEnabled);
  document.documentElement.dataset.reduceMotion = String(settings.reduceMotion);
}

function previewAppearance() {
  applyAppearance({
    theme: $("themeMode").value,
    accentColor: $("accentColor").value,
    compactInterface: $("compactInterface").checked,
    animationsEnabled: $("animationsEnabled").checked,
    reduceMotion: $("reduceMotion").checked
  });
}

systemThemeQuery.addEventListener("change", () => {
  if ($("themeMode").value === "system" || savedSettings?.theme === "system") {
    applyTheme("system");
  }
});

function updateSaveBar() {
  $("saveSettingsBar").classList.toggle("hidden", !hasUnsavedSettings());
}

async function clearAllChatHistory() {
  if (busy) return;
  if ((savedSettings?.confirmDestructiveActions ?? true) &&
    !window.confirm("Permanently delete all saved conversations? This cannot be undone.")) return;
  $("clearAllHistory").disabled = true;
  try {
    await window.personalAI.clearChatHistory();
    conversations = [];
    activeConversationId = null;
    conversation = [];
    renderHistory([]);
    renderConversationList();
    await refreshStoredDataInfo();
    showAppNotification({
      type: "success",
      title: "Chat history cleared",
      message: "All saved conversations were permanently deleted."
    });
  } catch (error) {
    showAppNotification({
      type: "failure",
      title: "Chat history could not be cleared",
      message: error.message || "Check local storage permissions and try again."
    });
  } finally {
    $("clearAllHistory").disabled = false;
  }
}

async function refreshSettings() {
  const settings = await window.personalAI.getSettings();
  savedSettings = {
    model: settings.model,
    hasApiKey: settings.hasApiKey,
    launchOnStartup: settings.launchOnStartup,
    autoCheckForUpdates: settings.autoCheckForUpdates,
    confirmBeforeClosing: settings.confirmBeforeClosing,
    saveChatHistory: settings.saveChatHistory,
    historyRetention: settings.historyRetention,
    appLockEnabled: settings.appLockEnabled,
    hasAppLockPin: settings.hasAppLockPin,
    confirmDestructiveActions: settings.confirmDestructiveActions,
    compactInterface: settings.compactInterface,
    animationsEnabled: settings.animationsEnabled,
    reduceMotion: settings.reduceMotion,
    language: settings.language,
    responseLength: settings.responseLength,
    responsePersonality: settings.responsePersonality,
    customPersonality: settings.customPersonality,
    accentColor: settings.accentColor,
    aiMemoryEnabled: settings.aiMemoryEnabled,
    aiMemory: settings.aiMemory,
    autoRelaunchAfterUpdate: settings.autoRelaunchAfterUpdate,
    familyFriendlyMode: settings.familyFriendlyMode,
    useHardwareAcceleration: settings.useHardwareAcceleration,
    createDesktopShortcut: settings.createDesktopShortcut,
    createStartMenuShortcut: settings.createStartMenuShortcut,
    theme: settings.theme
  };
  applyAppearance(settings);
  window.applyLocale(settings.language);
  updateMainViewChrome();
  $("modelName").textContent = settings.model.split("/").pop();
  $("connectionText").textContent = settings.hasApiKey ? "AI configuration saved" : "API key needed";
  $("connectionText").previousElementSibling.classList.toggle("ok", settings.hasApiKey);
  $("keyStatus").textContent = settings.hasApiKey
    ? "An encrypted API key is saved on this PC. Leave blank to keep it."
    : "No API key saved yet.";
  selectModel(settings.model);
  $("launchOnStartup").checked = settings.launchOnStartup;
  $("autoCheckForUpdates").checked = settings.autoCheckForUpdates;
  $("confirmBeforeClosing").checked = settings.confirmBeforeClosing;
  $("saveChatHistory").checked = settings.saveChatHistory;
  $("historyRetention").value = settings.historyRetention;
  $("appLockEnabled").checked = settings.appLockEnabled;
  $("appLockPin").value = "";
  $("confirmDestructiveActions").checked = settings.confirmDestructiveActions;
  $("compactInterface").checked = settings.compactInterface;
  $("animationsEnabled").checked = settings.animationsEnabled;
  $("reduceMotion").checked = settings.reduceMotion;
  $("accentColor").value = settings.accentColor;
  $("language").value = settings.language;
  $("responseLength").value = settings.responseLength;
  $("responsePersonality").value = settings.responsePersonality;
  $("customPersonality").value = settings.customPersonality;
  $("aiMemoryEnabled").checked = settings.aiMemoryEnabled;
  $("aiMemory").value = settings.aiMemory;
  updateCustomPersonalityVisibility();
  $("autoRelaunchAfterUpdate").checked = settings.autoRelaunchAfterUpdate;
  $("familyFriendlyMode").checked = settings.familyFriendlyMode;
  $("useHardwareAcceleration").checked = settings.useHardwareAcceleration;
  $("createDesktopShortcut").checked = settings.createDesktopShortcut;
  $("createStartMenuShortcut").checked = settings.createStartMenuShortcut;
  $("themeMode").value = settings.theme;
  updateAppLockPinVisibility();
  $("graphicsRestartNotice").hidden = !settings.hardwareAccelerationRestartRequired;
  $("apiKey").value = "";
  $("settingsFeedback").textContent = "";
  updateSaveBar();
}

function switchSettingsTab(tab) {
  const tabs = [
    ["generalSettingsTab", "generalSettingsPanel"],
    ["aiConfigurationSettingsTab", "aiConfigurationSettingsPanel"],
    ["appearanceSettingsTab", "appearanceSettingsPanel"],
    ["privacySettingsTab", "privacySettingsPanel"],
    ["aboutSettingsTab", "aboutSettingsPanel"]
  ];
  tabs.forEach(([tabId, panelId]) => {
    const active = tabId === tab;
    $(tabId).classList.toggle("active", active);
    $(tabId).setAttribute("aria-selected", String(active));
    $(tabId).tabIndex = active ? 0 : -1;
    $(panelId).hidden = !active;
  });
  if (tab === "privacySettingsTab") refreshStoredDataInfo();
}

function setUpdateBusy(busyState, buttonText = "Checking…", disableCheck = busyState) {
  $("updateSpinner").classList.toggle("hidden", !busyState);
  const checkButton = $("checkUpdates");
  checkButton.disabled = disableCheck;
  checkButton.textContent = busyState ? buttonText : "Check for updates";
  checkButton.setAttribute("aria-busy", String(busyState));
}

function setUpdateProgress(percent) {
  const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
  $("updateProgress").value = safePercent;
}

function clearUpdateCheckTimer() {
  if (updateCheckTimer) {
    clearTimeout(updateCheckTimer);
    updateCheckTimer = null;
  }
}

function setUpdateAction(action, label) {
  updateAction = action;
  const button = $("updateAction");
  button.textContent = label;
  button.hidden = !action;
  button.disabled = false;
}

function showUpdateStatus(update) {
  const status = update.status || "error";
  $("updateStatus").textContent = update.message || "Update status unavailable.";

  if (update.version) $("latestVersion").textContent = update.version;
  if (typeof update.releaseNotes === "string" && update.releaseNotes.trim()) {
    $("releaseNotesText").textContent = update.releaseNotes.trim();
    $("whatsNew").hidden = false;
  }

  if (status === "checking") {
    setUpdateBusy(true, "Checking…", false);
    $("updateProgress").classList.add("hidden");
    setUpdateAction(null, "");
    if (!updateCheckTimer) {
      updateCheckTimer = setTimeout(() => {
        showUpdateStatus({
          status: "error",
          message: "The update check timed out. Check your internet connection and try again."
        });
      }, 20000);
    }
    return;
  }

  clearUpdateCheckTimer();
  if (status === "downloading") {
    setUpdateBusy(true, "Downloading…");
    $("updateProgress").classList.remove("hidden");
    setUpdateProgress(update.percent);
    setUpdateAction(null, "");
    return;
  }

  if (status === "installing") {
    setUpdateBusy(true, "Installing…");
    $("updateProgress").classList.remove("hidden");
    setUpdateProgress(100);
    setUpdateAction(null, "");
    return;
  }

  setUpdateBusy(false);
  $("updateProgress").classList.add("hidden");

  if (status === "available") {
    $("latestVersion").textContent = update.version || "Available";
    if (typeof update.releaseNotes !== "string" || !update.releaseNotes.trim()) {
      $("releaseNotesText").textContent = "Release notes are not available for this version.";
    }
    setUpdateAction("download", update.version ? `Download v${update.version}` : "Download update");
    $("whatsNew").hidden = false;
    return;
  }

  if (status === "downloaded") {
    $("latestVersion").textContent = update.version || $("latestVersion").textContent;
    setUpdateAction("install", "Restart to update");
    $("whatsNew").hidden = false;
    return;
  }

  if (status === "error" && update.canRetryDownload && update.version) {
    $("latestVersion").textContent = update.version;
    setUpdateAction("download", `Retry download v${update.version}`);
    return;
  }

  if (status === "current" && update.version) {
    $("latestVersion").textContent = update.version;
  }
  setUpdateAction(null, "");
  $("whatsNew").hidden = true;
  $("whatsNew").setAttribute("aria-expanded", "false");
  $("releaseNotesPanel").classList.add("hidden");
}

function showAppNotification(result) {
  if (!result) return;
  const notice = $("appNotification");
  notice.classList.remove("success", "failure", "hidden");
  notice.classList.add(result.type === "success" ? "success" : "failure");
  $("appNotificationTitle").textContent = result.title;
  $("appNotificationMessage").textContent = result.message;
  clearTimeout(notificationTimer);
  notificationTimer = setTimeout(() => notice.classList.add("hidden"), 10000);
}

async function send(text) {
  const content = text.trim();
  if (!content || busy) return;
  let chat = activeConversation();
  if (!chat) {
    chat = createConversation();
    conversations.push(chat);
    activeConversationId = chat.id;
    conversation = chat.messages;
  }
  const initialMessageCount = conversation.length;
  const isFirstMessage = initialMessageCount === 0;
  const fallbackTitle = fallbackConversationTitle(content);
  busy = true;
  $("sendButton").disabled = true;
  conversation.push({ role: "user", content });
  if (isFirstMessage) chat.title = fallbackTitle;
  syncActiveConversation();
  addMessage("user", content);
  promptEl.value = "";
  const pending = addMessage("assistant", "Thinking…");
  try {
    await saveConversations();
    const answer = await window.personalAI.sendChat(conversation);
    pending.textContent = answer;
    conversation.push({ role: "assistant", content: answer });
    syncActiveConversation();
    await saveConversations();
    if (isFirstMessage) generateConversationTitle(chat.id, content);
  } catch (error) {
    pending.textContent = error.message || "Something went wrong.";
    pending.classList.add("error");
    conversation.splice(initialMessageCount);
    if (isFirstMessage) chat.title = "New chat";
    syncActiveConversation();
    try {
      await saveConversations();
    } catch (saveError) {
      console.error("Could not save the conversation after a failed message.", saveError);
    }
  } finally {
    busy = false;
    $("sendButton").disabled = false;
    promptEl.focus();
  }
}

function closeSettings() {
  if (hasUnsavedSettings() && !window.confirm("Discard your unsaved settings?")) return;
  if (savedSettings) applyAppearance(savedSettings);
  else applyTheme("dark");
  window.applyLocale(savedSettings?.language || "en");
  $("settingsModal").classList.add("hidden");
  $("apiKey").value = "";
}

$("chatForm").addEventListener("submit", event => {
  event.preventDefault();
  send(promptEl.value);
});
promptEl.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    $("chatForm").requestSubmit();
  }
});
document.addEventListener("click", event => {
  const suggestion = event.target.closest("[data-prompt]");
  if (suggestion) {
    promptEl.value = suggestion.dataset.prompt;
    send(promptEl.value);
  }
});
$("newChat").addEventListener("click", async () => {
  if (busy) return;
  switchMainView("assistant");
  if (conversation.length === 0 && activeConversationId) {
    promptEl.focus();
    return;
  }
  startNewConversation();
});
$("assistantNav").addEventListener("click", () => switchMainView("assistant"));
$("pluginsNav").addEventListener("click", () => switchMainView("plugins"));
$("duckDuckGoPluginToggle").addEventListener("change", async event => {
  const toggle = event.currentTarget;
  const enabled = toggle.checked;
  toggle.disabled = true;
  $("duckDuckGoPluginStatus").textContent = enabled
    ? "Installing DuckDuckGo Search locally…"
    : "Uninstalling DuckDuckGo Search…";
  try {
    const status = await window.personalAI.setDuckDuckGoPluginEnabled(enabled);
    renderDuckDuckGoPluginStatus(status);
    showAppNotification({
      type: "success",
      title: enabled ? "DuckDuckGo Search installed" : "DuckDuckGo Search uninstalled",
      message: enabled
        ? "The plugin is installed and enabled. Restart Personal AI to activate web search."
        : "The plugin has been disabled and removed. It is no longer available to the assistant."
    });
  } catch (error) {
    toggle.checked = !enabled;
    $("duckDuckGoInstallBadge").textContent = enabled ? "Installation failed" : "Removal failed";
    $("duckDuckGoInstallBadge").classList.remove("enabled");
    $("duckDuckGoInstallBadge").classList.add("error");
    $("duckDuckGoPluginHint").textContent = error.message || "The plugin could not be installed.";
    $("duckDuckGoPluginStatus").textContent = error.message || "The plugin state could not be changed.";
    showAppNotification({
      type: "failure",
      title: enabled ? "Plugin installation failed" : "Plugin could not be removed",
      message: error.message || "DuckDuckGo Search was not changed."
    });
  } finally {
    toggle.disabled = false;
  }
});
$("conversationList").addEventListener("click", event => {
  const button = event.target.closest("[data-conversation-id]");
  if (button) openConversation(button.dataset.conversationId);
});
$("conversationList").addEventListener("contextmenu", event => {
  const button = event.target.closest("[data-conversation-id]");
  if (button) showConversationContextMenu(event, button);
});
$("conversationList").addEventListener("keydown", event => {
  const button = event.target.closest("[data-conversation-id]");
  if (button && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
    const rect = button.getBoundingClientRect();
    showConversationContextMenu(event, button, { x: rect.left + 12, y: rect.bottom });
  }
});
$("conversationContextMenu").addEventListener("click", event => {
  const button = event.target.closest("[data-conversation-action]");
  if (!button) return;
  const chatId = contextMenuConversationId;
  const action = button.dataset.conversationAction;
  closeConversationContextMenu();
  if (action === "rename") openRenameConversation(chatId);
  if (action === "delete") deleteConversation(chatId);
});
$("conversationContextMenu").addEventListener("keydown", event => {
  const items = [...$("conversationContextMenu").querySelectorAll("[role='menuitem']")];
  const currentIndex = items.indexOf(document.activeElement);
  let nextIndex;
  if (event.key === "ArrowDown") nextIndex = (currentIndex + 1) % items.length;
  else if (event.key === "ArrowUp") nextIndex = (currentIndex - 1 + items.length) % items.length;
  else if (event.key === "Home") nextIndex = 0;
  else if (event.key === "End") nextIndex = items.length - 1;
  if (nextIndex !== undefined) {
    event.preventDefault();
    items[nextIndex].focus();
  }
});
document.addEventListener("pointerdown", event => {
  const menu = $("conversationContextMenu");
  const target = event.target instanceof Element ? event.target : null;
  if (!menu.classList.contains("hidden") && target && !menu.contains(target)) {
    closeConversationContextMenu();
  }
});
window.addEventListener("resize", () => closeConversationContextMenu());
window.addEventListener("scroll", () => closeConversationContextMenu(), true);
$("renameConversationForm").addEventListener("submit", async event => {
  event.preventDefault();
  const chat = conversations.find(item => item.id === renamingConversationId);
  const title = $("renameConversationInput").value.trim();
  if (!chat || !title) {
    $("renameConversationError").textContent = title ? "This conversation is no longer available." : "Enter a conversation name.";
    $("renameConversationInput").focus();
    return;
  }
  if (title === chat.title) {
    closeRenameConversation();
    return;
  }

  const previousConversations = conversations;
  const timestamp = new Date().toISOString();
  const updatedConversations = conversations.map(item =>
    item.id === chat.id ? { ...item, title, updatedAt: timestamp } : item
  );
  conversations = updatedConversations;
  renderConversationList();
  busy = true;
  $("sendButton").disabled = true;
  $("saveConversationName").disabled = true;
  $("cancelRenameConversation").disabled = true;
  $("closeRenameConversation").disabled = true;
  $("renameConversationInput").disabled = true;
  try {
    await saveConversations();
    closeRenameConversation();
  } catch (error) {
    conversations = previousConversations;
    renderConversationList();
    $("renameConversationError").textContent = error.message || "The conversation name could not be saved.";
    $("renameConversationInput").focus();
  } finally {
    busy = false;
    $("sendButton").disabled = false;
    $("saveConversationName").disabled = false;
    $("cancelRenameConversation").disabled = false;
    $("closeRenameConversation").disabled = false;
    $("renameConversationInput").disabled = false;
  }
});
$("cancelRenameConversation").addEventListener("click", closeRenameConversation);
$("closeRenameConversation").addEventListener("click", closeRenameConversation);
$("renameConversationModal").addEventListener("click", event => {
  if (event.target.id === "renameConversationModal" && !busy) closeRenameConversation();
});
$("openSettings").addEventListener("click", async () => {
  try {
    await refreshSettings();
    $("settingsModal").classList.remove("hidden");
    $("generalSettingsTab").focus();
  } catch (error) {
    showAppNotification({
      type: "failure",
      title: "Settings could not be loaded",
      message: error.message || "Check local settings storage and try again."
    });
  }
});
$("closeSettings").addEventListener("click", closeSettings);
$("settingsModal").addEventListener("click", event => {
  if (event.target.id === "settingsModal") closeSettings();
});
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (!$("conversationContextMenu").classList.contains("hidden")) {
    closeConversationContextMenu(true);
    return;
  }
  if (!$("renameConversationModal").classList.contains("hidden")) {
    if (!busy) closeRenameConversation();
    return;
  }
  if (!$("settingsModal").classList.contains("hidden")) closeSettings();
});
$("generalSettingsTab").addEventListener("click", () => switchSettingsTab("generalSettingsTab"));
$("aiConfigurationSettingsTab").addEventListener("click", () =>
  switchSettingsTab("aiConfigurationSettingsTab")
);
$("appearanceSettingsTab").addEventListener("click", () => switchSettingsTab("appearanceSettingsTab"));
$("privacySettingsTab").addEventListener("click", () => switchSettingsTab("privacySettingsTab"));
$("aboutSettingsTab").addEventListener("click", () => switchSettingsTab("aboutSettingsTab"));
document.querySelectorAll(".settings-tab").forEach((tab, index, tabs) => {
  tab.addEventListener("keydown", event => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const offset = event.key === "ArrowDown" ? 1 : -1;
    const next = tabs[(index + offset + tabs.length) % tabs.length];
    next.focus();
    switchSettingsTab(next.id);
  });
});
$("modelInput").addEventListener("input", updateSaveBar);
$("modelInput").addEventListener("change", updateSaveBar);
$("apiKey").addEventListener("input", updateSaveBar);
$("launchOnStartup").addEventListener("change", updateSaveBar);
$("autoCheckForUpdates").addEventListener("change", updateSaveBar);
$("confirmBeforeClosing").addEventListener("change", updateSaveBar);
$("saveChatHistory").addEventListener("change", updateSaveBar);
$("historyRetention").addEventListener("change", updateSaveBar);
$("appLockEnabled").addEventListener("change", () => {
  updateAppLockPinVisibility();
  updateSaveBar();
});
$("appLockPin").addEventListener("input", updateSaveBar);
$("confirmDestructiveActions").addEventListener("change", updateSaveBar);
$("compactInterface").addEventListener("change", () => {
  previewAppearance();
  updateSaveBar();
});
$("animationsEnabled").addEventListener("change", () => {
  previewAppearance();
  updateSaveBar();
});
$("reduceMotion").addEventListener("change", () => {
  previewAppearance();
  updateSaveBar();
});
$("accentColor").addEventListener("change", () => {
  previewAppearance();
  updateSaveBar();
});
$("language").addEventListener("change", updateSaveBar);
$("language").addEventListener("change", () => window.applyLocale($("language").value));
$("responseLength").addEventListener("change", updateSaveBar);
$("responsePersonality").addEventListener("change", () => {
  updateCustomPersonalityVisibility();
  updateSaveBar();
});
$("customPersonality").addEventListener("input", updateSaveBar);
$("aiMemoryEnabled").addEventListener("change", updateSaveBar);
$("aiMemory").addEventListener("input", updateSaveBar);
$("clearAiMemory").addEventListener("click", () => {
  $("aiMemory").value = "";
  updateSaveBar();
});
$("autoRelaunchAfterUpdate").addEventListener("change", updateSaveBar);
$("familyFriendlyMode").addEventListener("change", updateSaveBar);
$("useHardwareAcceleration").addEventListener("change", updateSaveBar);
$("createDesktopShortcut").addEventListener("change", updateSaveBar);
$("createStartMenuShortcut").addEventListener("change", updateSaveBar);
$("themeMode").addEventListener("change", () => {
  previewAppearance();
  updateSaveBar();
});
$("clearAllHistory").addEventListener("click", clearAllChatHistory);
$("refreshStoredData").addEventListener("click", refreshStoredDataInfo);
$("openStoredData").addEventListener("click", async () => {
  try {
    await window.personalAI.openStoredDataFolder();
  } catch (error) {
    showAppNotification({
      type: "failure",
      title: "Stored data folder could not be opened",
      message: error.message || "Check local storage permissions."
    });
  }
});
$("saveSettings").addEventListener("click", async () => {
  const button = $("saveSettings");
  button.disabled = true;
  $("settingsStatus").textContent = "Saving securely on this PC…";
  try {
    await window.personalAI.saveSettings({
      apiKey: $("apiKey").value,
      model: $("modelInput").value,
      launchOnStartup: $("launchOnStartup").checked,
      autoCheckForUpdates: $("autoCheckForUpdates").checked,
      confirmBeforeClosing: $("confirmBeforeClosing").checked,
      saveChatHistory: $("saveChatHistory").checked,
      historyRetention: $("historyRetention").value,
      appLockEnabled: $("appLockEnabled").checked,
      appLockPin: $("appLockPin").value,
      confirmDestructiveActions: $("confirmDestructiveActions").checked,
      compactInterface: $("compactInterface").checked,
      animationsEnabled: $("animationsEnabled").checked,
      reduceMotion: $("reduceMotion").checked,
      language: $("language").value,
      responseLength: $("responseLength").value,
      responsePersonality: $("responsePersonality").value,
      customPersonality: $("customPersonality").value,
      accentColor: $("accentColor").value,
      aiMemoryEnabled: $("aiMemoryEnabled").checked,
      aiMemory: $("aiMemory").value,
      autoRelaunchAfterUpdate: $("autoRelaunchAfterUpdate").checked,
      familyFriendlyMode: $("familyFriendlyMode").checked,
      useHardwareAcceleration: $("useHardwareAcceleration").checked,
      createDesktopShortcut: $("createDesktopShortcut").checked,
      createStartMenuShortcut: $("createStartMenuShortcut").checked,
      theme: $("themeMode").value
    });
    await refreshSettings();
    $("settingsFeedback").textContent = "Settings saved securely on this PC.";
  } catch (error) {
    $("settingsStatus").textContent = error.message || "Settings could not be saved.";
  } finally {
    button.disabled = false;
    updateSaveBar();
  }
});

$("checkUpdates").addEventListener("click", async () => {
  showUpdateStatus({ status: "checking", message: "Checking GitHub Releases…" });
  try {
    const result = await window.personalAI.checkForUpdates();
    if (result.status === "error" || result.status === "development") showUpdateStatus(result);
  } catch (error) {
    showUpdateStatus({ status: "error", message: error.message || "Update check failed." });
  }
});
$("updateAction").addEventListener("click", async () => {
  const action = updateAction;
  const button = $("updateAction");
  button.disabled = true;
  try {
    if (action === "download") {
      showUpdateStatus({ status: "downloading", percent: 0, message: "Preparing update download…" });
      await window.personalAI.downloadUpdate();
    } else if (action === "install") {
      const relaunchAfterUpdate = savedSettings?.autoRelaunchAfterUpdate ?? true;
      showUpdateStatus({
        status: "installing",
        message: relaunchAfterUpdate
          ? "Installing update. Personal AI will reopen automatically."
          : "Installing update. Reopen Personal AI after installation finishes."
      });
      await window.personalAI.installUpdate();
    }
  } catch (error) {
    showUpdateStatus({
      status: "error",
      version: $("latestVersion").textContent,
      canRetryDownload: action === "download",
      message: error.message || "The update could not be completed."
    });
  } finally {
    button.disabled = false;
  }
});
$("whatsNew").addEventListener("click", () => {
  const expanded = $("whatsNew").getAttribute("aria-expanded") === "true";
  $("whatsNew").setAttribute("aria-expanded", String(!expanded));
  $("releaseNotesPanel").classList.toggle("hidden", expanded);
});
$("dismissAppNotification").addEventListener("click", () => $("appNotification").classList.add("hidden"));
window.personalAI.onUpdateStatus(showUpdateStatus);

async function initializeApplication() {
  if (applicationInitialized) return;
  applicationInitialized = true;
  try {
    conversations = await window.personalAI.loadHistory();
    const mostRecent = sortConversationsByRecent()[0];
    if (mostRecent) {
      activeConversationId = mostRecent.id;
      renderHistory(mostRecent.messages);
    } else {
      renderHistory([]);
    }
    renderConversationList();
    await refreshSettings();
    await refreshDuckDuckGoPluginStatus();
    for (const chat of conversations) {
      if ((!chat.title.trim() ||
        chat.title === "New chat" ||
        chat.title === "The model returned an empty response.") && chat.messages.length) {
        const firstPrompt = chat.messages.find(message => message.role === "user")?.content;
        if (firstPrompt) {
          chat.title = fallbackConversationTitle(firstPrompt);
          generateConversationTitle(chat.id, firstPrompt);
        }
      }
    }
    renderConversationList();
    await saveConversations();
  } catch (error) {
    $("connectionText").textContent = "Settings unavailable";
    showAppNotification({
      type: "failure",
      title: "Personal AI could not load its local data",
      message: error.message || "Check local storage permissions."
    });
  }

  try {
    $("currentVersion").textContent = await window.personalAI.getAppVersion();
  } catch (error) {
    $("currentVersion").textContent = "Unavailable";
  }

  try {
    showAppNotification(await window.personalAI.getStartupUpdateResult());
  } catch (error) {
    showAppNotification({
      type: "failure",
      title: "Update status could not be loaded",
      message: error.message || "The app could not confirm the previous update."
    });
  }
}

$("appUnlockPin").addEventListener("input", () => {
  $("appUnlockPin").value = $("appUnlockPin").value.replace(/\D/g, "").slice(0, 6);
});
$("appUnlockForm").addEventListener("submit", async event => {
  event.preventDefault();
  const button = $("appUnlockForm").querySelector("button[type='submit']");
  button.disabled = true;
  $("appUnlockError").textContent = "";
  try {
    const result = await window.personalAI.unlockApp($("appUnlockPin").value);
    if (!result.success) {
      $("appUnlockError").textContent = result.message;
      $("appUnlockPin").select();
      return;
    }
    $("appLockScreen").classList.add("hidden");
    $("appShell").hidden = false;
    $("appUnlockPin").value = "";
    await initializeApplication();
  } catch (error) {
    $("appUnlockError").textContent = error.message || "Could not unlock Personal AI.";
  } finally {
    button.disabled = false;
  }
});

(async () => {
  try {
    const lockState = await window.personalAI.getAppLockState();
    if (lockState.locked) {
      $("appShell").hidden = true;
      $("appLockScreen").classList.remove("hidden");
      window.applyLocale(lockState.language || "en");
      $("appUnlockPin").focus();
      return;
    }
    await initializeApplication();
  } catch (error) {
    showAppNotification({
      type: "failure",
      title: "Personal AI could not start",
      message: error.message || "Could not check the app lock state."
    });
  }
})();
