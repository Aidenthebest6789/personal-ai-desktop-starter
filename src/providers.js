"use strict";

/* ==========================================================================
   Provider registry (light + free models only)
   --------------------------------------------------------------------------
   - Groq: only free GPT‑OSS + small Llama models
   - OpenAI: free gpt‑4o‑mini
   - Anthropic: Claude (paid)
   - OpenRouter: only free models
   - Together: only free models
   - Mistral: only free models
   - DeepSeek: only free models
   ========================================================================== */

const DEFAULT_MODEL = "llama-3.1-8b-instant";

const PROVIDERS = Object.freeze([
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: DEFAULT_MODEL,
    models: [
      // Free + lightweight Groq models
      "openai/gpt-oss-20b",        // free
      "openai/gpt-oss-120b"        // free
    ]
  },

  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    models: [
      "gpt-4o-mini" // free
    ]
  },

  {
    id: "anthropic",
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-3-5-sonnet-20241022",
    models: [
      "claude-3-5-sonnet-20241022",
      "claude-3-5-haiku-20241022",
      "claude-3-opus-20240229"
    ],
    paidModels: new Set([
      "claude-3-5-sonnet-20241022",
      "claude-3-5-haiku-20241022",
      "claude-3-opus-20240229"
    ])
  },

  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    models: [
      "openai/gpt-4o-mini",
      "meta-llama/llama-3.1-8b-instruct",
      "deepseek/deepseek-chat",
      "google/gemini-2.0-flash"
    ]
  },

  {
    id: "together",
    label: "Together",
    baseUrl: "https://api.together.xyz/v1",
    defaultModel: "meta-llama/Llama-3.1-8B-Instruct-Turbo",
    models: [
      "meta-llama/Llama-3.1-8B-Instruct-Turbo",
      "mistralai/Mixtral-8x7B-Instruct-v0.1",
      "Qwen/Qwen2.5-7B-Instruct"
    ]
  },

  {
    id: "mistral",
    label: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    defaultModel: "mistral-small-latest",
    models: [
      "mistral-small-latest",
      "pixtral-12b-2409",
      "open-mistral-nemo"
    ]
  },

  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek/deepseek‑v4.1‑flash‑free",
    models: [
      "deepseek/deepseek‑v4.1‑flash‑free",
      "deepseek/deepseek‑v4‑flash‑0731",
      "deepseek‑v4‑flash",
      "deepseek‑v3.2‑thinking"
    ]
  }
].map(p => Object.freeze({ ...p, requiresKey: true })));

const LEGACY_ALIASES = Object.freeze({
  "openai-compatible": "openai",
  "OpenAI-compatible": "openai",
  "Groq": "groq",
  "ollama": "groq",
  "lmstudio": "groq"
});

function getProvider(id) {
  const resolved = LEGACY_ALIASES[id] || id;
  return PROVIDERS.find(p => p.id === resolved) || PROVIDERS[0];
}

function providerBaseUrl(id) {
  return getProvider(id).baseUrl;
}

function providerModels(id) {
  return getProvider(id).models;
}

/* --------------------------------------------------------------------------
   Base URL validation (security)
   ------------------------------------------------------------------------ */

function isBlockedHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, "");

  if (host.includes(":") || host.startsWith("[")) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan") || host.endsWith(".home.arpa")) return true;
  if (!host.includes(".")) return true;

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

function maskKey(key) {
  if (typeof key !== "string" || !key) return "";
  return key.length <= 8 ? "••••" : `••••••••${key.slice(-4)}`;
}

function cleanApiKey(key) {
  const value = typeof key === "string" ? key.trim() : "";
  if (!value) return "";
  if (value.length > 512 || /\s/.test(value) || /[^\x21-\x7E]/.test(value)) {
    throw new Error("That does not look like a valid API key.");
  }
  return value;
}

function redactSecrets(text, keys) {
  let out = String(text ?? "");
  for (const key of keys || []) {
    if (typeof key === "string" && key.length >= 8) out = out.split(key).join("[redacted]");
  }
  return out;
}

function listProviders() {
  return PROVIDERS.map(({ id, label, baseUrl, defaultModel, models, paidModels, requiresKey }) => ({
    id, label, baseUrl, defaultModel, models, paidModels: paidModels ? [...paidModels] : [], requiresKey
  }));
}

module.exports = {
  PROVIDERS,
  DEFAULT_MODEL,
  getProvider,
  providerBaseUrl,
  providerModels,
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
