const $ = (id) => document.getElementById(id);
const messagesEl = $("messages");
const promptEl = $("prompt");
let conversation = [];
let busy = false;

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
  items.forEach(m => { conversation.push(m); addMessage(m.role, m.content); });
}
async function refreshSettings() {
  const s = await window.personalAI.getSettings();
  $("modelName").textContent = s.model.split("/").pop();
  $("connectionText").textContent = s.hasApiKey ? "OpenRouter configured" : "API key needed";
  $("connectionText").previousElementSibling.classList.toggle("ok", s.hasApiKey);
  $("keyStatus").textContent = s.hasApiKey ? "An encrypted API key is saved on this PC. Leave blank to keep it." : "No API key saved yet.";
  $("modelInput").value = s.model;
}
async function send(text) {
  const content = text.trim();
  if (!content || busy) return;
  busy = true; $("sendButton").disabled = true;
  conversation.push({ role: "user", content });
  addMessage("user", content);
  promptEl.value = "";
  const pending = addMessage("assistant", "Thinking…");
  try {
    const answer = await window.personalAI.sendChat(conversation);
    pending.textContent = answer;
    conversation.push({ role: "assistant", content: answer });
    await window.personalAI.saveHistory(conversation);
  } catch (err) {
    pending.textContent = err.message || "Something went wrong.";
    pending.classList.add("error");
    conversation.pop();
  } finally {
    busy = false; $("sendButton").disabled = false; promptEl.focus();
  }
}
$("chatForm").addEventListener("submit", e => { e.preventDefault(); send(promptEl.value); });
promptEl.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("chatForm").requestSubmit(); }
});
document.addEventListener("click", e => {
  const suggestion = e.target.closest("[data-prompt]");
  if (suggestion) { promptEl.value = suggestion.dataset.prompt; send(promptEl.value); }
});
$("newChat").addEventListener("click", async () => { conversation = []; await window.personalAI.saveHistory([]); renderHistory([]); });
$("openSettings").addEventListener("click", () => $("settingsModal").classList.remove("hidden"));
$("closeSettings").addEventListener("click", () => $("settingsModal").classList.add("hidden"));
$("settingsModal").addEventListener("click", e => { if (e.target.id === "settingsModal") $("settingsModal").classList.add("hidden"); });
$("checkUpdates").addEventListener("click", async () => {
  $("checkUpdates").disabled = true;
  $("updateStatus").textContent = "Checking for updates…";
  $("updateAction").hidden = true;
  try {
    showUpdateStatus(await window.personalAI.checkForUpdates());
  } catch (e) {
    showUpdateStatus({ status: "error", message: e.message || "Update check failed." });
  } finally {
    $("checkUpdates").disabled = false;
  }
});
$("updateAction").addEventListener("click", async () => {
  const actionButton = $("updateAction");
  actionButton.disabled = true;
  try {
    if (updateAction === "download") {
      $("updateStatus").textContent = "Starting update download…";
      await window.personalAI.downloadUpdate();
    } else if (updateAction === "install") {
      await window.personalAI.installUpdate();
    }
  } catch (e) {
    showUpdateStatus({ status: "error", message: e.message || "The update could not be installed." });
  } finally {
    actionButton.disabled = false;
  }
});
let updateAction = null;
function showUpdateStatus(update) {
  $("updateStatus").textContent = update.message || "Update status unavailable.";
  $("checkUpdates").disabled = update.status === "checking";
  const actionButton = $("updateAction");
  updateAction = null;
  actionButton.hidden = true;

  if (update.status === "available") {
    updateAction = "download";
    actionButton.textContent = `Download v${update.version}`;
    actionButton.hidden = false;
  } else if (update.status === "downloaded") {
    updateAction = "install";
    actionButton.textContent = "Restart to update";
    actionButton.hidden = false;
  }
}
window.personalAI.onUpdateStatus(showUpdateStatus);
window.personalAI.getAppVersion().then(version => {
  $("updateStatus").textContent = `Version ${version}. Select Check for updates to check GitHub Releases.`;
}).catch(e => {
  $("updateStatus").textContent = e.message || "App version unavailable.";
});
$("saveSettings").addEventListener("click", async () => {
  const saveButton = $("saveSettings");
  saveButton.disabled = true;
  $("settingsStatus").textContent = "Saving…";
  try {
    const result = await window.personalAI.saveSettings({ apiKey: $("apiKey").value, model: $("modelInput").value });
    $("apiKey").value = "";
    await refreshSettings();
    $("settingsStatus").textContent = result.hasApiKey ? "Saved on this PC." : "Model saved on this PC.";
  } catch (e) {
    $("settingsStatus").textContent = e.message || "Settings could not be saved.";
  } finally {
    saveButton.disabled = false;
  }
});
(async () => {
  try { renderHistory(await window.personalAI.loadHistory()); await refreshSettings(); }
  catch (e) { $("connectionText").textContent = "Settings unavailable"; }
})();
