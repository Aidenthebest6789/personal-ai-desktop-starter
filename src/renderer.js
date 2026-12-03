const $ = id => document.getElementById(id);
const messagesEl = $("messages");
const promptEl = $("prompt");
const DEFAULT_MODEL = "openai/gpt-oss-120b";
let conversation = [];
let busy = false;
let savedSettings = null;
let updateAction = null;
let updateCheckTimer = null;
let notificationTimer = null;

function addMessage(role, content, isError = false) {
  $("welcome")?.remove();
  const row = document.createElement("div");
  row.className = `message ${role}`;
  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = role === "user" ? "Y" : "✦";
  const bubble = document.createElement("div");
  bubble.className = "bubble" + (isError ? " error" : "");
  bubble.textContent = content;
  row.append(avatar, bubble);
  messagesEl.append(row);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return bubble;
}

function renderHistory(items) {
  conversation = [];
  messagesEl.innerHTML = "";
  if (!items.length) {
    messagesEl.innerHTML = `<div id="welcome" class="welcome"><div class="welcome-mark">✦</div><h2>What can I help you with?</h2><p>Your private AI workspace. Ask a question, brainstorm an idea, or get help with code.</p><div class="suggestions"><button class="suggestion" data-prompt="Help me plan a new software project.">⌘ <span><b>Plan a project</b><small>Turn an idea into a plan</small></span></button><button class="suggestion" data-prompt="Explain a programming concept in simple terms.">⌁ <span><b>Learn something</b><small>Get a clear explanation</small></span></button><button class="suggestion" data-prompt="Help me debug this code. Ask me to paste it first.">⌘ <span><b>Debug code</b><small>Work through a coding issue</small></span></button><button class="suggestion" data-prompt="Help me brainstorm useful app ideas.">✧ <span><b>Brainstorm ideas</b><small>Explore possibilities</small></span></button></div></div>`;
    return;
  }
  items.forEach(message => {
    conversation.push(message);
    addMessage(message.role, message.content);
  });
}

function hasUnsavedSettings() {
  if (!savedSettings) return false;
  const model = $("modelInput").value.trim() || DEFAULT_MODEL;
  return model !== savedSettings.model ||
    Boolean($("apiKey").value.trim()) ||
    $("autoRelaunchAfterUpdate").checked !== savedSettings.autoRelaunchAfterUpdate;
}

function updateSaveBar() {
  $("saveSettingsBar").classList.toggle("hidden", !hasUnsavedSettings());
}

async function refreshSettings() {
  const settings = await window.personalAI.getSettings();
  savedSettings = {
    model: settings.model,
    hasApiKey: settings.hasApiKey,
    autoRelaunchAfterUpdate: settings.autoRelaunchAfterUpdate
  };
  $("modelName").textContent = settings.model.split("/").pop();
  $("connectionText").textContent = settings.hasApiKey ? "AI assistance configured" : "API key needed";
  $("connectionText").previousElementSibling.classList.toggle("ok", settings.hasApiKey);
  $("keyStatus").textContent = settings.hasApiKey
    ? "An encrypted API key is saved on this PC. Leave blank to keep it."
    : "No API key saved yet.";
  $("modelInput").value = settings.model;
  $("autoRelaunchAfterUpdate").checked = settings.autoRelaunchAfterUpdate;
  $("apiKey").value = "";
  $("settingsFeedback").textContent = "";
  updateSaveBar();
}

function switchSettingsTab(tab) {
  const aiActive = tab === "aiSettingsTab";
  $("aiSettingsTab").classList.toggle("active", aiActive);
  $("aiSettingsTab").setAttribute("aria-selected", String(aiActive));
  $("aiSettingsTab").tabIndex = aiActive ? 0 : -1;
  $("aiSettingsPanel").hidden = !aiActive;
  $("aboutSettingsTab").classList.toggle("active", !aiActive);
  $("aboutSettingsTab").setAttribute("aria-selected", String(!aiActive));
  $("aboutSettingsTab").tabIndex = aiActive ? -1 : 0;
  $("aboutSettingsPanel").hidden = aiActive;
}

function setUpdateBusy(busyState) {
  $("updateSpinner").classList.toggle("hidden", !busyState);
  $("checkUpdates").disabled = busyState;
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
    setUpdateBusy(true);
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
    setUpdateBusy(true);
    $("updateProgress").classList.remove("hidden");
    setUpdateProgress(update.percent);
    setUpdateAction(null, "");
    return;
  }

  if (status === "installing") {
    setUpdateBusy(true);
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
  busy = true;
  $("sendButton").disabled = true;
  conversation.push({ role: "user", content });
  addMessage("user", content);
  promptEl.value = "";
  const pending = addMessage("assistant", "Thinking…");
  try {
    const answer = await window.personalAI.sendChat(conversation);
    pending.textContent = answer;
    conversation.push({ role: "assistant", content: answer });
    await window.personalAI.saveHistory(conversation);
  } catch (error) {
    pending.textContent = error.message || "Something went wrong.";
    pending.classList.add("error");
    conversation.pop();
  } finally {
    busy = false;
    $("sendButton").disabled = false;
    promptEl.focus();
  }
}

function closeSettings() {
  if (hasUnsavedSettings() && !window.confirm("Discard your unsaved AI settings?")) return;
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
  conversation = [];
  await window.personalAI.saveHistory([]);
  renderHistory([]);
});
$("openSettings").addEventListener("click", async () => {
  try {
    await refreshSettings();
    $("settingsModal").classList.remove("hidden");
    $("aiSettingsTab").focus();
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
  if (event.key === "Escape" && !$("settingsModal").classList.contains("hidden")) closeSettings();
});
$("aiSettingsTab").addEventListener("click", () => switchSettingsTab("aiSettingsTab"));
$("aboutSettingsTab").addEventListener("click", () => switchSettingsTab("aboutSettingsTab"));
$("modelInput").addEventListener("input", updateSaveBar);
$("apiKey").addEventListener("input", updateSaveBar);
$("autoRelaunchAfterUpdate").addEventListener("change", updateSaveBar);
$("saveSettings").addEventListener("click", async () => {
  const button = $("saveSettings");
  button.disabled = true;
  $("settingsStatus").textContent = "Saving securely on this PC…";
  try {
    await window.personalAI.saveSettings({
      apiKey: $("apiKey").value,
      model: $("modelInput").value,
      autoRelaunchAfterUpdate: $("autoRelaunchAfterUpdate").checked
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

(async () => {
  try {
    renderHistory(await window.personalAI.loadHistory());
    await refreshSettings();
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
})();
