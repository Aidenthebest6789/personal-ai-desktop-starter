"use strict";

/* ==========================================================================
   Provider registry
   --------------------------------------------------------------------------
   Online providers only. Backward compatible: PROVIDERS, getProvider() and
   providerBaseUrl() work as before. No local/private addresses are allowed.
   ========================================================================== */

const PROVIDERS = Object.freeze([
  { id: "groq",       label: "Groq",       baseUrl: "https://api.groq.com/openai/v1", defaultModel: "openai/gpt-oss-120b" },
  { id: "openai",     label: "OpenAI",     baseUrl: "https://api.openai.com/v1",      defaultModel: "gpt-4o-mini" },
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1",   defaultModel: "openai/gpt-4o-mini" },
  { id: "together",   label: "Together",   baseUrl: "https://api.together.xyz/v1",    defaultModel: "meta-llama/Llama-3.3-70B-Instruct-Turbo" },
  { id: "mistral",    label: "Mistral",    baseUrl: "https://api.mistral.ai/v1",      defaultModel: "mistral-small-latest" },
  { id: "deepseek",   label: "DeepSeek",   baseUrl: "https://api.deepseek.com/v1",    defaultModel: "deepseek-chat" },
  { id: "custom",     label: "Custom",     baseUrl: "",                               defaultModel: "" }
].map(p => Object.freeze({ ...p, requiresKey: true })));

// Ids saved by older versions of the app map onto the new registry.
// (Old "ollama" / "lmstudio" choices fall back to custom, which will ask for a public https URL.)
const LEGACY_ALIASES = Object.freeze({
  "openai-compatible": "custom",
  "OpenAI-compatible": "custom",
  "Groq": "groq",
  "ollama": "custom",
  "lmstudio": "custom"
});

const CUSTOM = PROVIDERS.find(p => p.id === "custom");

function getProvider(id) {
  const resolved = LEGACY_ALIASES[id] || id;
  return PROVIDERS.find(p => p.id === resolved) || CUSTOM;
}

function providerBaseUrl(id) {
  return getProvider(id).baseUrl;
}

/* --------------------------------------------------------------------------
   Base URL validation (security)
   --------------------------------------------------------------------------
   The API key is sent to whatever URL is configured, so a bad URL can leak it.
   Rules:
   - https:// only
   - no username/password, query string or hash
   - no localhost, loopback, private-network, link-local or IPv6-literal hosts
   ------------------------------------------------------------------------ */

function isBlockedHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, "");

  if (host.includes(":") || host.startsWith("[")) return true; // IPv6 literals
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan") || host.endsWith(".home.arpa")) return true;
  if (!host.includes(".")) return true; // bare names like "myserver"

  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  return false;
}

function normalizeBaseUrl(input) {
  if (typeof input !== "string" || !input.trim()) {
    throw new Error("Enter a base URL for this provider.");
  }
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error("The base URL is not a valid web address.");
  }
  if (url.protocol !== "https:") {
    throw new Error("The base URL must start with https://.");
  }
  if (url.username || url.password) {
    throw new Error("The base URL must not contain a username or password.");
  }
  if (url.search || url.hash) {
    throw new Error("The base URL must not contain a query string or fragment.");
  }
  if (isBlockedHost(url.hostname)) {
    throw new Error("Local and private network addresses are not allowed. Use a public provider URL.");
  }
  return url.href.replace(/\/+$/, "");
}

// Picks the user's saved base URL if there is one, otherwise the provider default.
// Always returns a validated URL (throws a readable error if it is unusable).
function resolveBaseUrl(id, userBaseUrl) {
  const provider = getProvider(id);
  const candidate = (typeof userBaseUrl === "string" && userBaseUrl.trim()) || provider.baseUrl;
  return normalizeBaseUrl(candidate);
}

function chatEndpoint(id, userBaseUrl) {
  return `${resolveBaseUrl(id, userBaseUrl)}/chat/completions`;
}

function modelsEndpoint(id, userBaseUrl) {
  return `${resolveBaseUrl(id, userBaseUrl)}/models`;
}

/* --------------------------------------------------------------------------
   Key helpers (security)
   ------------------------------------------------------------------------ */

// Shows only the last 4 characters, e.g. "••••••••abcd". Never send full keys to the UI.
function maskKey(key) {
  if (typeof key !== "string" || !key) return "";
  return key.length <= 8 ? "••••" : `••••••••${key.slice(-4)}`;
}

// Basic sanity check so pasted junk (spaces, newlines, huge text) is rejected before storing.
function cleanApiKey(key) {
  const value = typeof key === "string" ? key.trim() : "";
  if (!value) return "";
  if (value.length > 512 || /\s/.test(value) || /[^\x21-\x7E]/.test(value)) {
    throw new Error("That does not look like a valid API key.");
  }
  return value;
}

// Removes any known key from text (for example an error message) before it is logged or shown.
function redactSecrets(text, keys) {
  let out = String(text ?? "");
  for (const key of keys || []) {
    if (typeof key === "string" && key.length >= 8) out = out.split(key).join("[redacted]");
  }
  return out;
}

/* --------------------------------------------------------------------------
   Safe data for the settings UI (contains no secrets)
   ------------------------------------------------------------------------ */

function listProviders() {
  return PROVIDERS.map(({ id, label, baseUrl, defaultModel, requiresKey }) => ({
    id, label, baseUrl, defaultModel, requiresKey
  }));
}

module.exports = {
  PROVIDERS,
  getProvider,
  providerBaseUrl,
  normalizeBaseUrl,
  resolveBaseUrl,
  chatEndpoint,
  modelsEndpoint,
  maskKey,
  cleanApiKey,
  redactSecrets,
  listProviders
};
module.exports.default = module.exports;