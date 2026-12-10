/* ==========================================================================
   Personal AI - Renderer process
   --------------------------------------------------------------------------
    1. Constants & configuration
    2. DOM helpers
    3. Application state
    4. Messages & chat rendering
    5. Conversations (list, create, open, rename, delete)
    6. Main view switching & plugins
    7. Settings (data-driven fields, appearance, tabs, storage info)
    8. Updates
    9. Notifications
   10. Sending messages
   11. Modals & focus management
   12. Event wiring
   13. Startup
   ========================================================================== */

/* ------------------------------------------------------------------------
   1. Constants & configuration
   ------------------------------------------------------------------------ */

const DEFAULT_MODEL = "llama-3.1-8b-instant";
const NEW_CHAT_TITLE = "New chat";
const EMPTY_RESPONSE_TITLE = "The model returned an empty response.";

const UPDATE_CHECK_TIMEOUT_MS = 20000;
const NOTIFICATION_DURATION_MS = 10000;

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])"
].join(",");

const WELCOME_SUGGESTIONS = [
  {
    glyph: "⌘",
    prompt: "Help me plan a new software project.",
    titleKey: "planProject",
    title: "Plan a project",
    descriptionKey: "planProjectDescription",
    description: "Turn an idea into a plan"
  },
  {
    glyph: "⌁",
    prompt: "Explain a programming concept in simple terms.",
    titleKey: "learnSomething",
    title: "Learn something",
    descriptionKey: "learnSomethingDescription",
    description: "Get a clear explanation"
  },
  {
    glyph: "⌘",
    prompt: "Help me debug this code. Ask me to paste it first.",
    titleKey: "debugCode",
    title: "Debug code",
    descriptionKey: "debugCodeDescription",
    description: "Work through a coding issue"
  },
  {
    glyph: "✧",
    prompt: "Help me brainstorm useful app ideas.",
    titleKey: "brainstormIdeas",
    title: "Brainstorm ideas",
    descriptionKey: "brainstormIdeasDescription",
    description: "Explore possibilities"
  }
];

const SETTINGS_TABS = [
  ["generalSettingsTab", "generalSettingsPanel"],
  ["aiConfigurationSettingsTab", "aiConfigurationSettingsPanel"],
  ["appearanceSettingsTab", "appearanceSettingsPanel"],
  ["privacySettingsTab", "privacySettingsPanel"],
  ["updateLogSettingsTab", "updateLogSettingsPanel"],
  ["aboutSettingsTab", "aboutSettingsPanel"]
];

/**
 * Every simple setting that maps one saved key to one form control.
 * This single list drives loading, change detection, saving and listeners.
 *   key      - property name in the saved settings object
 *   id       - element id of the control
 *   kind     - "checkbox" | "select" | "text"
 *   onChange - optional extra work to run when the control changes
 */
const SETTINGS_FIELDS = [
  { key: "launchOnStartup", id: "launchOnStartup", kind: "checkbox" },
  { key: "autoCheckForUpdates", id: "autoCheckForUpdates", kind: "checkbox" },
  { key: "confirmBeforeClosing", id: "confirmBeforeClosing", kind: "checkbox" },
  { key: "saveChatHistory", id: "saveChatHistory", kind: "checkbox" },
  { key: "historyRetention", id: "historyRetention", kind: "select" },
  { key: "appLockEnabled", id: "appLockEnabled", kind: "checkbox", onChange: () => updateAppLockPinVisibility() },
  { key: "confirmDestructiveActions", id: "confirmDestructiveActions", kind: "checkbox" },
  { key: "compactInterface", id: "compactInterface", kind: "checkbox", onChange: () => previewAppearance() },
  { key: "animationsEnabled", id: "animationsEnabled", kind: "checkbox", onChange: () => previewAppearance() },
  { key: "reduceMotion", id: "reduceMotion", kind: "checkbox", onChange: () => previewAppearance() },
  { key: "accentColor", id: "accentColor", kind: "select", onChange: () => previewAppearance() },
  { key: "language", id: "language", kind: "select", onChange: () => window.applyLocale($("language").value) },
  { key: "responseLength", id: "responseLength", kind: "select" },
  { key: "responsePersonality", id: "responsePersonality", kind: "select", onChange: () => updateCustomPersonalityVisibility() },
  { key: "customPersonality", id: "customPersonality", kind: "text" },
  { key: "aiMemoryEnabled", id: "aiMemoryEnabled", kind: "checkbox" },
  { key: "aiMemory", id: "aiMemory", kind: "text" },
  { key: "autoRelaunchAfterUpdate", id: "autoRelaunchAfterUpdate", kind: "checkbox" },
  { key: "familyFriendlyMode", id: "familyFriendlyMode", kind: "checkbox" },
  { key: "useHardwareAcceleration", id: "useHardwareAcceleration", kind: "checkbox" },
  { key: "createDesktopShortcut", id: "createDesktopShortcut", kind: "checkbox" },
  { key: "createStartMenuShortcut", id: "createStartMenuShortcut", kind: "checkbox" },
  { key: "theme", id: "themeMode", kind: "select", onChange: () => previewAppearance() },
  { key: "provider", id: "aiProvider", kind: "select" },
  { key: "baseUrl", id: "aiBaseUrl", kind: "text" },
  { key: "fallbackProvider", id: "fallbackProvider", kind: "select" },
  { key: "fallbackBaseUrl", id: "fallbackBaseUrl", kind: "text" },
  { key: "fallbackModel", id: "fallbackModel", kind: "text" }
];

/* ------------------------------------------------------------------------
   2. DOM helpers
   ------------------------------------------------------------------------ */

const $ = id => document.getElementById(id);
const messagesEl = $("messages");
const promptEl = $("prompt");
const systemThemeQuery = window.matchMedia("(prefers-color-scheme: dark)");

const errorMessage = (error, fallback) => (error && error.message) || fallback;

// Finds the option of a <select> that a saved value refers to. The saved value
// can be an option value or the option's display text ("Groq", "None", ...), in
// any letter case. Returns null when nothing matches.
function matchSelectOption(element, value) {
  const wanted = String(value ?? "").trim().toLowerCase();
  const candidates = wanted === "none"
    ? ["", "none"]
    : [wanted, wanted.replace(/\s+/g, "-")];
  const options = [...element.options];
  for (const candidate of candidates) {
    const match = options.find(option => option.value.toLowerCase() === candidate) ||
      options.find(option => option.textContent.trim().toLowerCase() === candidate);
    if (match) return match;
  }
  return null;
}

function readField(field) {
  const element = $(field.id);
  return field.kind === "checkbox" ? element.checked : element.value;
}

function writeField(field, value) {
  const element = $(field.id);
  if (field.kind === "checkbox") {
    element.checked = value;
  } else if (field.kind === "select") {
    const option = matchSelectOption(element, value);
    if (option) element.value = option.value;
  } else {
    element.value = value;
  }
}

function isVisible(element) {
  return !element.hidden && element.getClientRects().length > 0;
}

function scrollMessagesToBottom() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

/* ------------------------------------------------------------------------
   3. Application state
   ------------------------------------------------------------------------ */

// Conversations
let conversations = [];
let activeConversationId = null;
let conversation = [];
let busy = false;

// Settings & views
let savedSettings = null;
let currentMainView = "assistant";
let applicationInitialized = false;

// Updates & notifications
let updateAction = null;
let updateCheckTimer = null;
let notificationTimer = null;

// Context menu & rename dialog
let contextMenuConversationId = null;
let contextMenuTrigger = null;
let renamingConversationId = null;

function setBusy(state) {
  busy = state;
  $("sendButton").disabled = state;
}

/* ------------------------------------------------------------------------
   4. Messages & chat rendering
   ------------------------------------------------------------------------ */

// Renders assistant text as Markdown (headings, bold, italics, code, lists,
// tables, quotes, links). It only builds DOM nodes and text nodes, never HTML
// strings, so model output cannot inject markup.
const INLINE_MARKDOWN_PATTERN = /(`+)([^`][\s\S]*?)\1(?!`)|\*\*([^\s*][\s\S]*?)\*\*|\[([^\]\n]{1,160})\]\((https?:\/\/[^\s)]+)\)|<(https?:\/\/[^\s>]+)>|(https?:\/\/[^\s<>()\[\]]*[^\s<>()\[\].,;:!?'"*_])|\*([^\s*][^*\n]*?)\*/g;
const FENCE_PATTERN = /^\s*(```|~~~)\s*[\w+#.-]*\s*$/;
const HEADING_PATTERN = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const HORIZONTAL_RULE_PATTERN = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const LIST_ITEM_PATTERN = /^(\s*)([-*+•]|\d{1,9}[.)])\s+(.*)$/;
const BLOCKQUOTE_PATTERN = /^\s{0,3}>/;
const TABLE_SEPARATOR_PATTERN = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const MARKDOWN_BORDER = "1px solid rgba(128, 128, 128, 0.45)";
const MARKDOWN_SURFACE = "rgba(128, 128, 128, 0.16)";
const MARKDOWN_MONOSPACE = "ui-monospace, Consolas, 'Courier New', monospace";

function applyStyles(element, styles) {
  Object.assign(element.style, styles);
  return element;
}

function createSafeLink(href, label) {
  try {
    const url = new URL(href);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    const link = document.createElement("a");
    link.href = url.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = label;
    return link;
  } catch {
    return null;
  }
}

// Plain text where <br> tags (which models often use inside table cells) become line breaks.
function appendTextWithBreaks(container, text) {
  text.split(/<br\s*\/?>/i).forEach((part, index) => {
    if (index > 0) container.append(document.createElement("br"));
    if (part) container.append(document.createTextNode(part));
  });
}

function appendInline(container, text) {
  let offset = 0;
  for (const match of text.matchAll(INLINE_MARKDOWN_PATTERN)) {
    appendTextWithBreaks(container, text.slice(offset, match.index));
    offset = match.index + match[0].length;

    if (match[2] !== undefined) {
      const code = document.createElement("code");
      code.textContent = match[2];
      applyStyles(code, {
        fontFamily: MARKDOWN_MONOSPACE,
        fontSize: "0.92em",
        background: MARKDOWN_SURFACE,
        padding: "0.1em 0.35em",
        borderRadius: "4px"
      });
      container.append(code);
    } else if (match[3] !== undefined) {
      const strong = document.createElement("strong");
      appendInline(strong, match[3]);
      container.append(strong);
    } else if (match[5] !== undefined) {
      container.append(createSafeLink(match[5], match[4]) || document.createTextNode(match[0]));
    } else if (match[6] !== undefined) {
      container.append(createSafeLink(match[6], match[6]) || document.createTextNode(match[0]));
    } else if (match[7] !== undefined) {
      container.append(createSafeLink(match[7], match[7]) || document.createTextNode(match[0]));
    } else {
      const emphasis = document.createElement("em");
      appendInline(emphasis, match[8]);
      container.append(emphasis);
    }
  }
  appendTextWithBreaks(container, text.slice(offset));
}

function isTableStart(lines, index) {
  const next = lines[index + 1];
  return lines[index].includes("|") &&
    next !== undefined &&
    next.includes("|") &&
    TABLE_SEPARATOR_PATTERN.test(next);
}

function isBlockStart(lines, index) {
  const line = lines[index];
  return FENCE_PATTERN.test(line) ||
    HEADING_PATTERN.test(line) ||
    HORIZONTAL_RULE_PATTERN.test(line) ||
    LIST_ITEM_PATTERN.test(line) ||
    BLOCKQUOTE_PATTERN.test(line) ||
    isTableStart(lines, index);
}

function splitTableRow(line) {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, "|"));
}

function styleTableCell(cell, alignment, isHeader) {
  applyStyles(cell, {
    border: MARKDOWN_BORDER,
    padding: "6px 10px",
    verticalAlign: "top",
    textAlign: alignment || "left",
    whiteSpace: "normal"
  });
  if (isHeader) applyStyles(cell, { background: MARKDOWN_SURFACE, fontWeight: "600" });
}

function renderTable(container, lines, start) {
  const header = splitTableRow(lines[start]);
  const alignments = splitTableRow(lines[start + 1]).map(cell => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    return left ? "left" : "";
  });

  const table = applyStyles(document.createElement("table"), { borderCollapse: "collapse" });
  const headRow = table.createTHead().insertRow();
  header.forEach((text, column) => {
    const cell = document.createElement("th");
    styleTableCell(cell, alignments[column], true);
    appendInline(cell, text);
    headRow.append(cell);
  });

  const body = table.createTBody();
  let index = start + 2;
  while (index < lines.length && lines[index].trim() && lines[index].includes("|")) {
    const row = body.insertRow();
    const values = splitTableRow(lines[index]);
    header.forEach((_text, column) => {
      const cell = document.createElement("td");
      styleTableCell(cell, alignments[column], false);
      appendInline(cell, values[column] ?? "");
      row.append(cell);
    });
    index++;
  }

  const wrapper = applyStyles(document.createElement("div"), { overflowX: "auto", margin: "0 0 0.6em" });
  wrapper.append(table);
  container.append(wrapper);
  return index;
}

function renderList(container, lines, start) {
  const stack = [];
  let lastItem = null;
  let index = start;

  while (index < lines.length) {
    let line = lines[index];
    if (!line.trim()) {
      // A blank line only continues the list when another item follows it.
      let next = index + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      if (next >= lines.length || !LIST_ITEM_PATTERN.test(lines[next])) break;
      index = next;
      line = lines[index];
    }
    const match = line.match(LIST_ITEM_PATTERN);
    if (!match || HORIZONTAL_RULE_PATTERN.test(line)) break;

    const indent = match[1].replace(/\t/g, "    ").length;
    const ordered = /\d/.test(match[2][0]);
    while (stack.length && indent < stack[stack.length - 1].indent) stack.pop();

    let top = stack[stack.length - 1];
    let sameLevelParent = null;
    if (top && indent === top.indent && (top.list.tagName === "OL") !== ordered) {
      // The list type changed at the same level (bullets to numbers): start a new list.
      sameLevelParent = top.parent;
      stack.pop();
      top = stack[stack.length - 1];
    }
    if (sameLevelParent || !top || indent > top.indent) {
      const holder = sameLevelParent || (top && lastItem ? lastItem : container);
      const list = document.createElement(ordered ? "ol" : "ul");
      applyStyles(list, {
        margin: holder === container ? "0 0 0.6em" : "0.2em 0 0.2em",
        paddingLeft: "1.4em",
        listStyleType: ordered ? "decimal" : "disc"
      });
      const number = Number(match[2].match(/\d+/)?.[0]);
      if (ordered && number !== 1) list.start = number;
      holder.append(list);
      top = { indent, list, parent: holder };
      stack.push(top);
    }

    const item = applyStyles(document.createElement("li"), { margin: "0.2em 0" });
    appendInline(item, match[3]);
    top.list.append(item);
    lastItem = item;
    index++;
  }
  return index;
}

function renderMarkdown(container, source) {
  const lines = String(source).replace(/\r\n?/g, "\n").split("\n");
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index++;
      continue;
    }

    const fence = line.match(FENCE_PATTERN);
    if (fence) {
      const code = [];
      index++;
      while (index < lines.length && !lines[index].trim().startsWith(fence[1])) code.push(lines[index++]);
      index++;
      const pre = applyStyles(document.createElement("pre"), {
        overflowX: "auto",
        margin: "0 0 0.6em",
        padding: "10px 12px",
        background: MARKDOWN_SURFACE,
        borderRadius: "8px",
        whiteSpace: "pre"
      });
      const codeElement = applyStyles(document.createElement("code"), { fontFamily: MARKDOWN_MONOSPACE, fontSize: "0.92em" });
      codeElement.textContent = code.join("\n");
      pre.append(codeElement);
      container.append(pre);
      continue;
    }

    if (HORIZONTAL_RULE_PATTERN.test(line)) {
      container.append(applyStyles(document.createElement("hr"), {
        border: "none",
        borderTop: MARKDOWN_BORDER,
        margin: "0.8em 0"
      }));
      index++;
      continue;
    }

    const heading = line.match(HEADING_PATTERN);
    if (heading) {
      const level = Math.min(heading[1].length + 2, 6);
      const element = applyStyles(document.createElement(`h${level}`), {
        margin: "0.8em 0 0.4em",
        fontWeight: "700",
        fontSize: level === 3 ? "1.15em" : level === 4 ? "1.05em" : "1em"
      });
      appendInline(element, heading[2]);
      container.append(element);
      index++;
      continue;
    }

    if (isTableStart(lines, index)) {
      index = renderTable(container, lines, index);
      continue;
    }

    if (BLOCKQUOTE_PATTERN.test(line)) {
      const quoted = [];
      while (index < lines.length && BLOCKQUOTE_PATTERN.test(lines[index])) {
        quoted.push(lines[index].replace(/^\s{0,3}>\s?/, ""));
        index++;
      }
      const quote = applyStyles(document.createElement("blockquote"), {
        margin: "0 0 0.6em",
        padding: "0 0 0 0.8em",
        borderLeft: "3px solid rgba(128, 128, 128, 0.6)"
      });
      renderMarkdown(quote, quoted.join("\n"));
      container.append(quote);
      continue;
    }

    if (LIST_ITEM_PATTERN.test(line)) {
      index = renderList(container, lines, index);
      continue;
    }

    const paragraph = applyStyles(document.createElement("p"), { margin: "0 0 0.6em" });
    let firstLine = true;
    while (index < lines.length && lines[index].trim() && (firstLine || !isBlockStart(lines, index))) {
      if (!firstLine) paragraph.append(document.createElement("br"));
      appendInline(paragraph, lines[index].trim());
      firstLine = false;
      index++;
    }
    container.append(paragraph);
  }

  if (container.lastElementChild) container.lastElementChild.style.marginBottom = "0";
}

// Appends assistant text as formatted Markdown.
function appendLinkedText(container, content) {
  renderMarkdown(container, content);
}

function createMessageElement(role, content, isError = false) {
  const row = document.createElement("div");
  row.className = `message ${role}`;

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.setAttribute("aria-hidden", "true");
  avatar.textContent = role === "user" ? "Y" : "✦";

  const bubble = document.createElement("div");
  bubble.className = "bubble" + (isError ? " error" : "");
  if (role === "assistant") appendLinkedText(bubble, content);
  else bubble.textContent = content;

  row.append(avatar, bubble);
  return { row, bubble };
}

function addMessage(role, content, isError = false) {
  $("welcome")?.remove();
  const { row, bubble } = createMessageElement(role, content, isError);
  messagesEl.append(row);
  scrollMessagesToBottom();
  return bubble;
}

function createWelcomeElement() {
  const welcome = document.createElement("div");
  welcome.id = "welcome";
  welcome.className = "welcome";

  const mark = document.createElement("div");
  mark.className = "welcome-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = "✦";

  const title = document.createElement("h2");
  title.dataset.i18n = "welcomeTitle";
  title.textContent = "What can I help you with?";

  const description = document.createElement("p");
  description.dataset.i18n = "welcomeDescription";
  description.textContent = "Your private AI workspace. Ask a question, brainstorm an idea, or get help with code.";

  const suggestions = document.createElement("div");
  suggestions.className = "suggestions";
  for (const item of WELCOME_SUGGESTIONS) {
    const button = document.createElement("button");
    button.className = "suggestion";
    button.type = "button";
    button.dataset.prompt = item.prompt;

    const label = document.createElement("span");
    const heading = document.createElement("b");
    heading.dataset.i18n = item.titleKey;
    heading.textContent = item.title;
    const detail = document.createElement("small");
    detail.dataset.i18n = item.descriptionKey;
    detail.textContent = item.description;
    label.append(heading, detail);

    button.append(`${item.glyph} `, label);
    suggestions.append(button);
  }

  welcome.append(mark, title, description, suggestions);
  return welcome;
}

function renderHistory(items) {
  conversation = items;
  messagesEl.replaceChildren();
  if (!items.length) {
    messagesEl.append(createWelcomeElement());
    window.applyLocale(savedSettings?.language || "en");
    return;
  }
  const fragment = document.createDocumentFragment();
  items.forEach(message => {
    fragment.append(createMessageElement(message.role, message.content).row);
  });
  messagesEl.append(fragment);
  scrollMessagesToBottom();
}

/* ------------------------------------------------------------------------
   5. Conversations
   ------------------------------------------------------------------------ */

function createConversation() {
  const timestamp = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title: NEW_CHAT_TITLE,
    createdAt: timestamp,
    updatedAt: timestamp,
    messages: []
  };
}

function fallbackConversationTitle(text) {
  const firstLine = text.trim().split(/\r?\n/, 1)[0].replace(/\s+/g, " ");
  if (firstLine.length <= 48) return firstLine || NEW_CHAT_TITLE;
  return `${firstLine.slice(0, 47).trimEnd()}…`;
}

function sortConversationsByRecent(items = conversations) {
  return [...items].sort((a, b) =>
    Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0)
  );
}

function activeConversation() {
  return conversations.find(chat => chat.id === activeConversationId);
}

function renderConversationList() {
  if (!$("conversationContextMenu").classList.contains("hidden")) {
    closeConversationContextMenu();
  }
  const fragment = document.createDocumentFragment();
  sortConversationsByRecent().forEach(chat => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `conversation-item${chat.id === activeConversationId ? " active" : ""}`;
    button.dataset.conversationId = chat.id;
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    if (chat.id === activeConversationId) button.setAttribute("aria-current", "true");
    button.textContent = chat.title || NEW_CHAT_TITLE;
    button.title = button.textContent;
    fragment.append(button);
  });
  $("conversationList").replaceChildren(fragment);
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

function generateConversationTitle(chatId, prompt) {
  const fallbackTitle = fallbackConversationTitle(prompt);
  window.personalAI.generateChatTitle(prompt).then(async title => {
    const chat = conversations.find(item => item.id === chatId);
    if (!chat || !title || (chat.title !== NEW_CHAT_TITLE && chat.title !== fallbackTitle)) return;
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

function focusConversationListItem(chatId) {
  const buttons = [...$("conversationList").querySelectorAll("[data-conversation-id]")];
  const button = buttons.find(item => item.dataset.conversationId === chatId);
  (button || $("newChat")).focus();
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
      message: errorMessage(error, "Check local chat storage and try again.")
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

async function deleteConversation(chatId) {
  const chat = conversations.find(item => item.id === chatId);
  if (!chat || busy) return;
  if ((savedSettings?.confirmDestructiveActions ?? true) &&
    !window.confirm(`Delete "${chat.title || NEW_CHAT_TITLE}"? This cannot be undone.`)) {
    focusConversationListItem(chatId);
    return;
  }

  const previousConversations = conversations;
  const previousConversationId = activeConversationId;
  const previousMessages = conversation;
  const removedActiveConversation = activeConversationId === chatId;
  setBusy(true);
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
      message: errorMessage(error, "Check local chat storage and try again.")
    });
  } finally {
    setBusy(false);
  }
  focusConversationListItem(activeConversationId || "");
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
      message: errorMessage(error, "Check local storage permissions and try again.")
    });
  } finally {
    $("clearAllHistory").disabled = false;
  }
}

// ---- Context menu ---------------------------------------------------------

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

// ---- Rename dialog --------------------------------------------------------

function setRenameFormDisabled(disabled) {
  ["saveConversationName", "cancelRenameConversation", "closeRenameConversation", "renameConversationInput"]
    .forEach(id => { $(id).disabled = disabled; });
}

function openRenameConversation(chatId) {
  const chat = conversations.find(item => item.id === chatId);
  if (!chat || busy) return;
  renamingConversationId = chat.id;
  $("renameConversationInput").value = chat.title || NEW_CHAT_TITLE;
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

async function submitRenameConversation(event) {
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
  conversations = conversations.map(item =>
    item.id === chat.id ? { ...item, title, updatedAt: timestamp } : item
  );
  renderConversationList();
  setBusy(true);
  setRenameFormDisabled(true);
  try {
    await saveConversations();
    closeRenameConversation();
  } catch (error) {
    conversations = previousConversations;
    renderConversationList();
    $("renameConversationError").textContent = errorMessage(error, "The conversation name could not be saved.");
    $("renameConversationInput").focus();
  } finally {
    setBusy(false);
    setRenameFormDisabled(false);
  }
}

/* ------------------------------------------------------------------------
   6. Main view switching & plugins
   ------------------------------------------------------------------------ */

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
    hint.textContent = "Web search is unavailable. Check the message below and try again.";
    message.textContent = status.error;
  } else if (status.serverStatus === "starting") {
    badge.textContent = "Starting";
    badge.classList.add("enabled");
    hint.textContent = "Starting web search…";
    message.textContent = "Starting DuckDuckGo Search.";
  } else if (status.serverStatus === "stopping") {
    badge.textContent = "Stopping";
    hint.textContent = "Stopping web search…";
    message.textContent = "Stopping DuckDuckGo Search.";
  } else if (status.serverRunning && !enabled) {
    badge.textContent = "Running";
    badge.classList.add("enabled");
    hint.textContent = "Web search started. Finishing plugin setup.";
    message.textContent = "DuckDuckGo Search is on.";
  } else if (enabled && status.active && status.serverRunning) {
    badge.textContent = "Running";
    badge.classList.add("enabled");
    hint.textContent = "On. The assistant can search the web.";
    message.textContent = "DuckDuckGo Search is on.";
  } else if (status.installed) {
    badge.textContent = "Running · disabled";
    hint.textContent = "Off. Turn this on to let the assistant search the web.";
    message.textContent = "DuckDuckGo Search is off.";
  } else {
    badge.textContent = "Available";
    hint.textContent = "Off. Turn this on to let the assistant search the web.";
    message.textContent = "DuckDuckGo Search is off.";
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
      error: errorMessage(error, "Plugin status could not be loaded.")
    });
  }
}

async function handleDuckDuckGoToggle(event) {
  const toggle = event.currentTarget;
  const enabled = toggle.checked;
  toggle.disabled = true;
  $("duckDuckGoPluginStatus").textContent = enabled
    ? "Turning on DuckDuckGo Search…"
    : "Turning off DuckDuckGo Search…";
  try {
    const status = await window.personalAI.setDuckDuckGoPluginEnabled(enabled);
    renderDuckDuckGoPluginStatus(status);
    showAppNotification({
      type: "success",
      title: enabled ? "DuckDuckGo Search enabled" : "DuckDuckGo Search disabled",
      message: enabled
        ? "The assistant can search the web with DuckDuckGo now."
        : "DuckDuckGo Search is turned off. The assistant can no longer search the web."
    });
  } catch (error) {
    toggle.checked = !enabled;
    $("duckDuckGoInstallBadge").textContent = enabled ? "Could not turn on" : "Could not turn off";
    $("duckDuckGoInstallBadge").classList.remove("enabled");
    $("duckDuckGoInstallBadge").classList.add("error");
    $("duckDuckGoPluginHint").textContent = errorMessage(error, "The plugin could not be turned on.");
    $("duckDuckGoPluginStatus").textContent = errorMessage(error, "The plugin state could not be changed.");
    showAppNotification({
      type: "failure",
      title: enabled ? "DuckDuckGo Search could not be turned on" : "DuckDuckGo Search could not be turned off",
      message: errorMessage(error, "DuckDuckGo Search was not changed.")
    });
  } finally {
    toggle.disabled = false;
  }
}

/* ------------------------------------------------------------------------
   7. Settings
   ------------------------------------------------------------------------ */

// ---- Appearance -----------------------------------------------------------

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

// ---- Form state -----------------------------------------------------------

function hasUnsavedSettings() {
  if (!savedSettings) return false;
  const model = $("modelInput").value.trim() || DEFAULT_MODEL;
  if (model !== savedSettings.model) return true;
  if ($("apiKey").value.trim()) return true;
  if ($("appLockPin").value) return true;
  return SETTINGS_FIELDS.some(field => readField(field) !== savedSettings[field.key]);
}

function updateSaveBar() {
  $("saveSettingsBar").classList.toggle("hidden", !hasUnsavedSettings());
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

function selectModel(model) {
  const select = $("modelInput");
  select.querySelector("[data-current-model]")?.remove();
  if (![...select.options].some(option => option.value === model)) {
    const option = document.createElement("option");
    option.value = model;
    option.textContent = `Current: ${model}`;
    option.dataset.currentModel = "true";
    select.append(option);
  }
  select.value = model;
}

function populateModelSelect(select, models, paidModels, selected) {
  select.replaceChildren();
  const paidSet = new Set(paidModels || []);
  for (const model of models) {
    const option = document.createElement("option");
    option.value = model;
    option.textContent = paidSet.has(model) ? `${model} (paid)` : model;
    option.dataset.paid = paidSet.has(model);
    select.append(option);
  }
  if (selected && [...select.options].some(option => option.value === selected)) {
    select.value = selected;
  } else if (select.options.length > 0) {
    select.value = select.options[0].value;
  }
}

// Returns the provider's default base URL.
async function fetchProviderInfo(providerId) {
  try {
    const result = await window.personalAI.getProviderModels(providerId);
    return { models: result.models || [], paidModels: result.paidModels || [], baseUrl: result.baseUrl || "" };
  } catch {
    return { models: [], paidModels: [], baseUrl: "" };
  }
}

async function populateModelDropdown(selectElement, providerId, selectedModel) {
  const { models, paidModels, baseUrl } = await fetchProviderInfo(providerId);
  populateModelSelect(selectElement, models, paidModels, selectedModel);
  return baseUrl;
}

async function updateProviderDependentFields(providerId) {
  const baseUrl = await populateModelDropdown($("modelInput"), providerId, $("modelInput").value);
  $("aiBaseUrl").value = baseUrl;

  // Auto-set fallback: if none or same as primary, clear it.
  const fallbackSelect = $("fallbackProvider");
  if (!fallbackSelect.value || fallbackSelect.value === providerId) {
    fallbackSelect.value = "";
  }
  await updateFallbackDependentFields();
}

async function updateFallbackDependentFields() {
  const fallbackId = $("fallbackProvider").value;
  const fallbackBaseUrl = $("fallbackBaseUrl");
  const fallbackModelSelect = $("fallbackModel");

  fallbackBaseUrl.value = "";
  populateModelSelect(fallbackModelSelect, [], "");

  if (!fallbackId) return;
  const baseUrl = await populateModelDropdown(fallbackModelSelect, fallbackId, $("fallbackModel").value);
  fallbackBaseUrl.value = baseUrl;
}

function collectSettingsPayload() {
  const payload = {
    apiKey: $("apiKey").value,
    model: $("modelInput").value,
    appLockPin: $("appLockPin").value
  };
  SETTINGS_FIELDS.forEach(field => {
    payload[field.key] = readField(field);
  });
  return payload;
}

async function refreshSettings() {
  const settings = await window.personalAI.getSettings();

  savedSettings = {
    model: settings.model,
    hasApiKey: settings.hasApiKey,
    hasAppLockPin: settings.hasAppLockPin
  };
  SETTINGS_FIELDS.forEach(field => {
    savedSettings[field.key] = settings[field.key];
  });

  applyAppearance(settings);
  updateMainViewChrome(); // also applies the saved language

  $("modelName").textContent = settings.model.split("/").pop();
  $("connectionText").textContent = settings.hasApiKey ? "AI configuration saved" : "API key needed";
  $("connectionText").previousElementSibling.classList.toggle("ok", settings.hasApiKey);
  $("keyStatus").textContent = settings.hasApiKey
    ? "An encrypted API key is saved on this PC. Leave blank to keep it."
    : "No API key saved yet.";

  await populateModelDropdown($("modelInput"), settings.provider, settings.model);
  selectModel(settings.model);

  if (settings.fallbackProvider) {
    await populateModelDropdown($("fallbackModel"), settings.fallbackProvider, settings.fallbackModel);
  } else {
    $("fallbackModel").replaceChildren();
  }

  SETTINGS_FIELDS.forEach(field => writeField(field, settings[field.key]));

  // The settings page can show some values differently than they are saved
  // (for example "Groq" for the saved "groq"). The baseline for detecting
  // changes is what each dropdown actually holds after loading, so the save
  // bar only appears after the person changes something.
  SETTINGS_FIELDS.forEach(field => {
    if (field.kind === "select") savedSettings[field.key] = readField(field);
  });

  $("appLockPin").value = "";
  $("apiKey").value = "";
  updateCustomPersonalityVisibility();
  updateAppLockPinVisibility();
  $("graphicsRestartNotice").hidden = !settings.hardwareAccelerationRestartRequired;
  $("settingsFeedback").textContent = "";
  updateSaveBar();
}

async function saveSettings() {
  const button = $("saveSettings");
  button.disabled = true;
  $("settingsStatus").textContent = "Saving securely on this PC…";
  try {
    await window.personalAI.saveSettings(collectSettingsPayload());
    await refreshSettings();
    $("settingsStatus").textContent = "";
    $("settingsFeedback").textContent = "Settings saved securely on this PC.";
  } catch (error) {
    $("settingsStatus").textContent = errorMessage(error, "Settings could not be saved.");
  } finally {
    button.disabled = false;
    updateSaveBar();
  }
}

// ---- Tabs -----------------------------------------------------------------

function switchSettingsTab(tab) {
  SETTINGS_TABS.forEach(([tabId, panelId]) => {
    const active = tabId === tab;
    $(tabId).classList.toggle("active", active);
    $(tabId).setAttribute("aria-selected", String(active));
    $(tabId).tabIndex = active ? 0 : -1;
    $(panelId).hidden = !active;
  });
  if (tab === "privacySettingsTab") refreshStoredDataInfo();
  if (tab === "updateLogSettingsTab") renderUpdateLog();
}

function handleSettingsTabKeydown(event, index, tabs) {
  const lastIndex = tabs.length - 1;
  let nextIndex;
  if (event.key === "ArrowDown") nextIndex = index === lastIndex ? 0 : index + 1;
  else if (event.key === "ArrowUp") nextIndex = index === 0 ? lastIndex : index - 1;
  else if (event.key === "Home") nextIndex = 0;
  else if (event.key === "End") nextIndex = lastIndex;
  if (nextIndex === undefined) return;
  event.preventDefault();
  const next = tabs[nextIndex];
  next.focus();
  switchSettingsTab(next.id);
}

function renderUpdateLog() {
  const list = $("updateLogList");
  if (!list) return;
  list.replaceChildren();

  for (const entry of UPDATE_LOG) {
    const card = document.createElement("div");
    card.className = "update-log-card";

    const header = document.createElement("div");
    header.className = "update-log-header";
    header.setAttribute("aria-expanded", "false");

    const version = document.createElement("div");
    version.className = "update-log-version";
    version.textContent = `Version ${entry.version}`;

    const date = document.createElement("div");
    date.className = "update-log-date";
    date.textContent = entry.date || "";

    const tag = document.createElement("span");
    tag.className = "update-log-tag";
    if (entry.tag === "new") {
      tag.textContent = "Most Recent";
    } else {
      tag.hidden = true;
    }

    const title = document.createElement("div");
    title.className = "update-log-title";
    title.textContent = entry.title || "";

    header.append(version, date, tag, title);

    const body = document.createElement("div");
    body.className = "update-log-body hidden";
    const ul = document.createElement("ul");
    ul.className = "update-log-changes";
    for (const change of entry.changes || []) {
      const li = document.createElement("li");
      li.textContent = change;
      ul.append(li);
    }
    body.append(ul);

    header.addEventListener("click", () => {
      const expanded = header.getAttribute("aria-expanded") === "true";
      header.setAttribute("aria-expanded", String(!expanded));
      body.classList.toggle("hidden", expanded);
    });

    card.append(header, body);
    list.append(card);
  }
}

// ---- Stored data ----------------------------------------------------------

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
      errorMessage(error, "Local storage information is unavailable.");
  }
}

async function openStoredDataFolder() {
  try {
    await window.personalAI.openStoredDataFolder();
  } catch (error) {
    showAppNotification({
      type: "failure",
      title: "Stored data folder could not be opened",
      message: errorMessage(error, "Check local storage permissions.")
    });
  }
}

/* ------------------------------------------------------------------------
   8. Updates
   ------------------------------------------------------------------------ */

function setUpdateBusy(busyState, buttonText = "Checking…", disableCheck = busyState) {
  $("updateSpinner").classList.toggle("hidden", !busyState);
  const checkButton = $("checkUpdates");
  checkButton.disabled = disableCheck;
  checkButton.textContent = busyState ? buttonText : "Check for updates";
  checkButton.setAttribute("aria-busy", String(busyState));
}

function setUpdateProgress(percent) {
  $("updateProgress").value = Math.max(0, Math.min(100, Number(percent) || 0));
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
      }, UPDATE_CHECK_TIMEOUT_MS);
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

async function handleCheckUpdates() {
  showUpdateStatus({ status: "checking", message: "Checking GitHub Releases…" });
  try {
    const result = await window.personalAI.checkForUpdates();
    if (result.status === "error" || result.status === "development") showUpdateStatus(result);
  } catch (error) {
    showUpdateStatus({ status: "error", message: errorMessage(error, "Update check failed.") });
  }
}

async function handleUpdateAction() {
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
      message: errorMessage(error, "The update could not be completed.")
    });
  } finally {
    button.disabled = false;
  }
}

function toggleReleaseNotes() {
  const expanded = $("whatsNew").getAttribute("aria-expanded") === "true";
  $("whatsNew").setAttribute("aria-expanded", String(!expanded));
  $("releaseNotesPanel").classList.toggle("hidden", expanded);
}

/* ------------------------------------------------------------------------
   9. Notifications
   ------------------------------------------------------------------------ */

function showAppNotification(result) {
  if (!result) return;
  const notice = $("appNotification");
  notice.classList.remove("success", "failure", "hidden");
  notice.classList.add(result.type === "success" ? "success" : "failure");
  $("appNotificationTitle").textContent = result.title;
  $("appNotificationMessage").textContent = result.message;
  clearTimeout(notificationTimer);
  notificationTimer = setTimeout(() => notice.classList.add("hidden"), NOTIFICATION_DURATION_MS);
}

/* ------------------------------------------------------------------------
   10. Sending messages
   ------------------------------------------------------------------------ */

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

  setBusy(true);
  conversation.push({ role: "user", content });
  if (isFirstMessage) chat.title = fallbackTitle;
  syncActiveConversation();
  addMessage("user", content);
  promptEl.value = "";
  const pending = addMessage("assistant", "Thinking…");

  try {
    await saveConversations();
    const answer = await window.personalAI.sendChat(conversation);
    pending.replaceChildren();
    appendLinkedText(pending, answer);
    conversation.push({ role: "assistant", content: answer });
    syncActiveConversation();
    await saveConversations();
    if (isFirstMessage) generateConversationTitle(chat.id, content);
  } catch (error) {
    if (error?.rateLimited) {
      showAppNotification({
        type: "failure",
        title: "Rate limit reached",
        message: error.message
      });
    }
    pending.textContent = errorMessage(error, "Something went wrong.");
    pending.classList.add("error");
    conversation.splice(initialMessageCount);
    if (isFirstMessage) chat.title = NEW_CHAT_TITLE;
    syncActiveConversation();
    try {
      await saveConversations();
    } catch (saveError) {
      console.error("Could not save the conversation after a failed message.", saveError);
    }
  } finally {
    setBusy(false);
    promptEl.focus();
  }
}

/* ------------------------------------------------------------------------
   11. Modals & focus management
   ------------------------------------------------------------------------ */

function openSettingsModal() {
  return refreshSettings().then(() => {
    $("settingsModal").classList.remove("hidden");
    $("generalSettingsTab").focus();
  }).catch(error => {
    showAppNotification({
      type: "failure",
      title: "Settings could not be loaded",
      message: errorMessage(error, "Check local settings storage and try again.")
    });
  });
}

function closeSettings() {
  if (hasUnsavedSettings() && !window.confirm("Discard your unsaved settings?")) return;
  if (savedSettings) applyAppearance(savedSettings);
  else applyTheme("dark");
  window.applyLocale(savedSettings?.language || "en");
  $("settingsModal").classList.add("hidden");
  $("apiKey").value = "";
  $("openSettings").focus();
}

// Keeps Tab / Shift+Tab inside an open dialog.
function trapFocus(event, container) {
  if (event.key !== "Tab") return;
  const focusable = [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter(isVisible);
  if (!focusable.length) {
    event.preventDefault();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !container.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !container.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

function handleDocumentKeydown(event) {
  if (event.key === "Tab") {
    if (!$("renameConversationModal").classList.contains("hidden")) {
      trapFocus(event, $("renameConversationModal"));
    } else if (!$("settingsModal").classList.contains("hidden")) {
      trapFocus(event, $("settingsModal"));
    }
    return;
  }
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
}

function handleContextMenuKeydown(event) {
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
}

/* ------------------------------------------------------------------------
   12. Event wiring
   ------------------------------------------------------------------------ */

function wireChatEvents() {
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
}

function wireNavigationEvents() {
  $("newChat").addEventListener("click", () => {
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
  $("duckDuckGoPluginToggle").addEventListener("change", handleDuckDuckGoToggle);
  window.personalAI.onDuckDuckGoPluginStatus(status => {
    if (currentMainView === "plugins") renderDuckDuckGoPluginStatus(status);
  });
}

function wireConversationEvents() {
  const list = $("conversationList");
  list.addEventListener("click", event => {
    const button = event.target.closest("[data-conversation-id]");
    if (button) openConversation(button.dataset.conversationId);
  });
  list.addEventListener("contextmenu", event => {
    const button = event.target.closest("[data-conversation-id]");
    if (button) showConversationContextMenu(event, button);
  });
  list.addEventListener("keydown", event => {
    const button = event.target.closest("[data-conversation-id]");
    if (button && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
      const rect = button.getBoundingClientRect();
      showConversationContextMenu(event, button, { x: rect.left + 12, y: rect.bottom });
    }
  });

  const menu = $("conversationContextMenu");
  menu.addEventListener("click", event => {
    const button = event.target.closest("[data-conversation-action]");
    if (!button) return;
    const chatId = contextMenuConversationId;
    const action = button.dataset.conversationAction;
    closeConversationContextMenu();
    if (action === "rename") openRenameConversation(chatId);
    if (action === "delete") deleteConversation(chatId);
  });
  menu.addEventListener("keydown", handleContextMenuKeydown);
  document.addEventListener("pointerdown", event => {
    const target = event.target instanceof Element ? event.target : null;
    if (!menu.classList.contains("hidden") && target && !menu.contains(target)) {
      closeConversationContextMenu();
    }
  });
  window.addEventListener("resize", () => closeConversationContextMenu());
  window.addEventListener("scroll", () => closeConversationContextMenu(), true);

  $("renameConversationForm").addEventListener("submit", submitRenameConversation);
  $("cancelRenameConversation").addEventListener("click", closeRenameConversation);
  $("closeRenameConversation").addEventListener("click", closeRenameConversation);
  $("renameConversationModal").addEventListener("click", event => {
    if (event.target.id === "renameConversationModal" && !busy) closeRenameConversation();
  });
}

function wireSettingsEvents() {
  $("openSettings").addEventListener("click", openSettingsModal);
  $("closeSettings").addEventListener("click", closeSettings);
  $("settingsModal").addEventListener("click", event => {
    if (event.target.id === "settingsModal") closeSettings();
  });
  document.addEventListener("keydown", handleDocumentKeydown);

  // Tabs
  SETTINGS_TABS.forEach(([tabId]) => {
    $(tabId).addEventListener("click", () => switchSettingsTab(tabId));
  });
  const tabs = document.querySelectorAll(".settings-tab");
  tabs.forEach((tab, index) => {
    tab.addEventListener("keydown", event => handleSettingsTabKeydown(event, index, [...tabs]));
  });

  // Form fields (one listener per field, driven by SETTINGS_FIELDS)
  SETTINGS_FIELDS.forEach(field => {
    const eventName = field.kind === "text" ? "input" : "change";
    $(field.id).addEventListener(eventName, () => {
      field.onChange?.();
      updateSaveBar();
    });
  });
  $("modelInput").addEventListener("input", updateSaveBar);
  $("modelInput").addEventListener("change", updateSaveBar);
  $("apiKey").addEventListener("input", updateSaveBar);
  $("appLockPin").addEventListener("input", updateSaveBar);

  // Provider-driven fields: changing the provider updates the base URL, models,
  // and auto-sets the fallback provider.
  $("aiProvider").addEventListener("change", async () => {
    await updateProviderDependentFields($("aiProvider").value);
    updateSaveBar();
  });
  $("fallbackProvider").addEventListener("change", async () => {
    await updateFallbackDependentFields();
    updateSaveBar();
  });

  // Actions
  $("clearAiMemory").addEventListener("click", () => {
    $("aiMemory").value = "";
    updateSaveBar();
  });
  $("clearAllHistory").addEventListener("click", clearAllChatHistory);
  $("refreshStoredData").addEventListener("click", refreshStoredDataInfo);
  $("openStoredData").addEventListener("click", openStoredDataFolder);
  $("saveSettings").addEventListener("click", saveSettings);

  systemThemeQuery.addEventListener("change", () => {
    if ($("themeMode").value === "system" || savedSettings?.theme === "system") {
      applyTheme("system");
    }
  });
}

function wireUpdateEvents() {
  $("checkUpdates").addEventListener("click", handleCheckUpdates);
  $("updateAction").addEventListener("click", handleUpdateAction);
  $("whatsNew").addEventListener("click", toggleReleaseNotes);
  $("dismissAppNotification").addEventListener("click", () => $("appNotification").classList.add("hidden"));

  const unsubscribe = window.personalAI.onUpdateStatus(showUpdateStatus);
  window.addEventListener("beforeunload", unsubscribe);
}

function wireLockScreenEvents() {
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
      $("appUnlockError").textContent = errorMessage(error, "Could not unlock Personal AI.");
    } finally {
      button.disabled = false;
    }
  });
}

/* ------------------------------------------------------------------------
   13. Startup
   ------------------------------------------------------------------------ */

function needsGeneratedTitle(chat) {
  const title = (chat.title || "").trim();
  return (!title || title === NEW_CHAT_TITLE || title === EMPTY_RESPONSE_TITLE) &&
    Array.isArray(chat.messages) && chat.messages.length > 0;
}

async function initializeApplication() {
  if (applicationInitialized) return;
  applicationInitialized = true;

  // Load settings and history in parallel. Settings apply the theme and language,
  // so they are applied before the history is rendered (renderHistory uses them).
  const [settingsResult, historyResult] = await Promise.allSettled([
    refreshSettings(),
    window.personalAI.loadHistory()
  ]);

  if (historyResult.status === "fulfilled") {
    conversations = historyResult.value;
    const mostRecent = sortConversationsByRecent()[0];
    if (mostRecent) activeConversationId = mostRecent.id;
    renderHistory(mostRecent ? mostRecent.messages : []);
    renderConversationList();
  }

  const failure = [settingsResult, historyResult].find(result => result.status === "rejected");
  if (failure) {
    $("connectionText").textContent = "Settings unavailable";
    showAppNotification({
      type: "failure",
      title: "Personal AI could not load its local data",
      message: errorMessage(failure.reason, "Check local storage permissions.")
    });
  }

  // Everything else is non-essential. Run it after the first paint so the
  // window is usable immediately.
  requestAnimationFrame(() => setTimeout(runDeferredStartup, 0));
}

// Work that must not delay the first paint: version label, previous-update
// result, and repairing placeholder chat titles. The DuckDuckGo plugin status
// is NOT loaded here; it loads when the Plugins page is opened.
function runDeferredStartup() {
  window.personalAI.getAppVersion()
    .then(version => { $("currentVersion").textContent = version; })
    .catch(() => { $("currentVersion").textContent = "Unavailable"; });

  window.personalAI.getStartupUpdateResult()
    .then(showAppNotification)
    .catch(error => showAppNotification({
      type: "failure",
      title: "Update status could not be loaded",
      message: errorMessage(error, "The app could not confirm the previous update.")
    }));

  let titlesChanged = false;
  for (const chat of conversations) {
    if (!needsGeneratedTitle(chat)) continue;
    const firstPrompt = chat.messages.find(message => message.role === "user")?.content;
    if (firstPrompt) {
      chat.title = fallbackConversationTitle(firstPrompt);
      generateConversationTitle(chat.id, firstPrompt);
      titlesChanged = true;
    }
  }
  if (titlesChanged) {
    renderConversationList();
    // Only rewrite the history file when something actually changed.
    saveConversations().catch(error => console.error("Could not save repaired chat titles.", error));
  }
}

async function boot() {
  try {
    const lockState = await window.personalAI.getAppLockState();
    if (lockState.locked) {
      $("appShell").hidden = true;
      $("appLockScreen").classList.remove("hidden");
      window.applyLocale(lockState.language || "en");
      $("appUnlockPin").focus();
      return;
    }
    $("appShell").hidden = false;
    await initializeApplication();
  } catch (error) {
    showAppNotification({
      type: "failure",
      title: "Personal AI could not start",
      message: errorMessage(error, "Could not check the app lock state.")
    });
  }
}

wireChatEvents();
wireNavigationEvents();
wireConversationEvents();
wireSettingsEvents();
wireUpdateEvents();
wireLockScreenEvents();
wireProviderFallbackEvents();
boot();

function wireProviderFallbackEvents() {
  window.personalAI.onProviderFallback(({ provider }) => {
    showAppNotification({
      type: "failure",
      title: "Rate limit reached — provider switched",
      message: `The primary provider reached its rate limit. Responding via ${provider}. Your conversation is preserved.`
    });
  });
}