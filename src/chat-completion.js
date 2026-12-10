"use strict";

const { extractAssistantText } = require("./chat-response");

const DEFAULT_MODEL = "llama-3.1-8b-instant";
const MAX_TOOL_ROUNDS = 8;
const MAX_TOOL_CALLS_PER_ROUND = 6;
const MAX_TOOL_RESULT_CHARS = 8000;
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 500;
const MAX_RETRY_DELAY_MS = 30_000;
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

class ChatCompletionError extends Error {
  constructor(message, { status, cause, retryable = false, provider = null, rateLimited = false, retryAfter = null } = {}) {
    super(message, { cause });
    this.name = "ChatCompletionError";
    this.status = status;
    this.retryable = retryable;
    this.provider = provider;
    this.rateLimited = rateLimited;
    this.retryAfter = retryAfter;
  }
}

const cancelledError = () => new ChatCompletionError("The request was cancelled.");

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(cancelledError());
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancelledError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function backoffDelay(attempt) {
  return RETRY_BASE_DELAY_MS * 2 ** (attempt - 1) * (0.75 + Math.random() * 0.5);
}

// Returns the wait in ms, or null when the server asks for a wait too long to be worth retrying.
function retryDelay(response, attempt) {
  const header = response.headers?.get?.("retry-after");
  const seconds = header === null || header === undefined || header === "" ? NaN : Number(header);
  if (!Number.isFinite(seconds)) return backoffDelay(attempt);
  const ms = Math.max(0, seconds) * 1000;
  return ms > MAX_RETRY_DELAY_MS ? null : ms;
}

// One request including reading the body, bounded by a timeout and an optional caller signal.
async function fetchOnce(fetchImpl, endpoint, init, callerSignal) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  const onCallerAbort = () => controller.abort();

  if (callerSignal?.aborted) controller.abort();
  else callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

  try {
    const response = await fetchImpl(endpoint, { ...init, signal: controller.signal });
    const data = await response.json().catch(() => ({}));
    return { response, data };
  } catch (error) {
    if (callerSignal?.aborted) throw cancelledError();
    if (timedOut) {
      throw new ChatCompletionError("The AI provider did not respond in time. Try again.", { cause: error, retryable: true });
    }
    throw new ChatCompletionError("Could not reach the AI provider. Check your internet connection.", { cause: error, retryable: true });
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}

async function postWithRetry(fetchImpl, endpoint, init, callerSignal) {
  for (let attempt = 1; ; attempt++) {
    let result;
    try {
      result = await fetchOnce(fetchImpl, endpoint, init, callerSignal);
    } catch (error) {
      if (error.retryable && attempt < MAX_ATTEMPTS) {
        await sleep(backoffDelay(attempt), callerSignal);
        continue;
      }
      throw error;
    }

    if (!result.response.ok && RETRYABLE_STATUSES.has(result.response.status) && attempt < MAX_ATTEMPTS) {
      const delay = retryDelay(result.response, attempt);
      if (delay !== null) {
        await sleep(delay, callerSignal);
        continue;
      }
    }
    return result;
  }
}

function httpError(response, data, providerName, usingTools = false) {
  const { status } = response;
  const detail = data?.error?.message;
  const header = response.headers?.get?.("retry-after");
  const seconds = header === null || header === undefined || header === "" ? NaN : Number(header);
  const retryAfter = Number.isFinite(seconds) ? Math.max(0, seconds) : null;
  if (status === 401) {
    return new ChatCompletionError(`Invalid ${providerName} API key. Check your key in Settings.`, { status, provider: providerName });
  }
  if (status === 429) {
    const wait = retryAfter ? ` Try again in ${Math.ceil(retryAfter)} seconds.` : "";
    return new ChatCompletionError(
      `${providerName} rate limit reached. Wait for your limit to reset or check your ${providerName} usage.${wait}`,
      { status, provider: providerName, rateLimited: true, retryAfter }
    );
  }
  if (usingTools && status === 400) {
    return new ChatCompletionError(
      `The selected ${providerName} model could not use DuckDuckGo Search: ${detail || "model tool calling is unavailable."}`,
      { status, provider: providerName }
    );
  }
  if (detail) {
    return new ChatCompletionError(`${providerName} request failed: ${detail}`, { status, provider: providerName });
  }
  return new ChatCompletionError(`${providerName} request failed (${status}).`, { status, provider: providerName });
}

function buildRequestBody({ model, transcript, temperature, maxTokens, tools, toolsExhausted }) {
  const body = { model, messages: transcript, temperature, max_tokens: maxTokens };
  if (tools?.length) {
    body.tools = tools;
    body.tool_choice = toolsExhausted ? "none" : "auto";
  }
  return body;
}

// Runs the model's tool calls in order and returns the messages to append to the transcript.
// Each result is capped so repeated searches do not exhaust the provider's per-minute token limit.
async function runToolCalls(toolCalls, toolExecutor) {
  const results = [];
  for (const call of toolCalls) {
    if (!call || typeof call.id !== "string" || !call.id) {
      throw new ChatCompletionError("The model returned a tool call without an ID.");
    }
    const content = await toolExecutor(call);
    if (typeof content !== "string") {
      throw new ChatCompletionError("The tool returned an invalid response.");
    }
    results.push({
      role: "tool",
      tool_call_id: call.id,
      content: content.length > MAX_TOOL_RESULT_CHARS
        ? `${content.slice(0, MAX_TOOL_RESULT_CHARS)}\n[truncated]`
        : content
    });
  }
  return results;
}

function createProviderClient({ name, endpoint, defaultModel, fetchImpl }) {
  if (typeof endpoint !== "string" || !endpoint.trim()) {
    throw new Error("A chat completion endpoint is required.");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch is not available for chat completions.");
  }

  async function requestChatCompletion(
    settings,
    messages,
    { temperature = 0.7, maxTokens = 2048, tools, toolExecutor, signal } = {}
  ) {
    if (!Array.isArray(messages)) {
      throw new ChatCompletionError("Chat messages must be provided as a list.");
    }
    if (typeof settings?.apiKey !== "string" || !settings.apiKey.trim()) {
      throw new ChatCompletionError(`Add your ${name} API key in Settings.`);
    }

    const model = settings.model || defaultModel;
    const usingTools = Boolean(tools?.length);
    const headers = {
      Authorization: `Bearer ${settings.apiKey.trim()}`,
      "Content-Type": "application/json"
    };
    const transcript = [...messages];

    for (let toolRounds = 0; ; toolRounds++) {
      const toolsExhausted = toolRounds >= MAX_TOOL_ROUNDS;
      const body = buildRequestBody({ model, transcript, temperature, maxTokens, tools, toolsExhausted });
      const { response, data } = await postWithRetry(
        fetchImpl,
        endpoint,
        { method: "POST", headers, body: JSON.stringify(body) },
        signal
      );
      if (!response.ok) throw httpError(response, data, name, usingTools);

      const message = data?.choices?.[0]?.message;
      if (!message || typeof message !== "object") {
        throw new ChatCompletionError("The model returned no response message.");
      }

      const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      if (!toolCalls.length) return extractAssistantText(message);

      if (!usingTools || typeof toolExecutor !== "function") {
        throw new ChatCompletionError("The model requested a tool that is not available.");
      }
      if (toolsExhausted) {
        throw new ChatCompletionError(
          "The assistant used web search too many times in this conversation. Try asking a simpler question or start a new chat.",
          { status: 422 }
        );
      }

      const callsToRun = toolCalls.slice(0, MAX_TOOL_CALLS_PER_ROUND);
      transcript.push({
        role: "assistant",
        content: typeof message.content === "string" ? message.content : null,
        tool_calls: callsToRun
      });
      transcript.push(...await runToolCalls(callsToRun, toolExecutor));
    }
  }

  requestChatCompletion.providerName = name;
  return requestChatCompletion;
}

// Builds a chat client over an ordered list of providers. The first provider is tried first.
// When a provider hits a rate limit and another provider is configured, the request is
// retried on the next provider. Rate-limit retries within a provider are capped (see
// MAX_ATTEMPTS) so the client never loops forever.
function createChatCompletionClient({ endpoint, defaultModel, providers, fetchImpl = globalThis.fetch, onFallback }) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch is not available for chat completions.");
  }

  let providerSpecs;
  if (Array.isArray(providers) && providers.length > 0) {
    providerSpecs = providers;
  } else {
    if (typeof endpoint !== "string" || !endpoint.trim()) {
      throw new Error("A chat completion endpoint is required.");
    }
    providerSpecs = [
      { name: "Groq", endpoint, defaultModel: defaultModel || DEFAULT_MODEL, isFallback: false }
    ];
  }

  const clients = providerSpecs.map(spec => {
    if (typeof spec.name !== "string" || !spec.name.trim()) {
      throw new Error("A provider name is required.");
    }
    return createProviderClient({
      name: spec.name,
      endpoint: spec.endpoint,
      defaultModel: spec.defaultModel,
      fetchImpl
    });
  });

  return async function requestChatCompletion(
    settings,
    messages,
    { temperature = 0.7, maxTokens = 2048, tools, toolExecutor, signal } = {}
  ) {
    if (!Array.isArray(messages)) {
      throw new ChatCompletionError("Chat messages must be provided as a list.");
    }

    let lastError;
    for (let index = 0; index < clients.length; index++) {
      const client = clients[index];
      const isLast = index === clients.length - 1;
      const callSettings = specNeedsFallbackModel(providerSpecs[index], settings)
        ? { ...settings, model: settings.fallbackModel || settings.model }
        : settings;
      try {
        const answer = await client(callSettings, messages, { temperature, maxTokens, tools, toolExecutor, signal });
        if (index > 0 && typeof onFallback === "function") {
          onFallback(client.providerName);
        }
        return answer;
      } catch (error) {
        lastError = error;
        if (error?.rateLimited === true && !isLast) {
          console.error(
            `The ${client.providerName} provider hit its rate limit; falling back to the next provider.`,
            error
          );
          continue;
        }
        throw error;
      }
    }
    throw lastError;
  };
}

function specNeedsFallbackModel(spec, settings) {
  return Boolean(spec.isFallback && settings);
}

module.exports = { createChatCompletionClient, ChatCompletionError };