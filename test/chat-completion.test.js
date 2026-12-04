const assert = require("node:assert/strict");
const test = require("node:test");
const { createChatCompletionClient } = require("../src/chat-completion");

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers }
  });
}

test("chat completion runs a function tool and sends its result back to the model", async () => {
  const requests = [];
  const toolCall = {
    id: "call-search-1",
    type: "function",
    function: {
      name: "duckduckgo_search",
      arguments: "{\"query\":\"latest Electron release\"}"
    }
  };
  const replies = [
    jsonResponse({ choices: [{ message: { role: "assistant", content: null, tool_calls: [toolCall] } }] }),
    jsonResponse({ choices: [{ message: { role: "assistant", content: "Electron release details [source](https://example.com)." } }] })
  ];
  const complete = createChatCompletionClient({
    endpoint: "https://api.example.test/chat/completions",
    defaultModel: "test-model",
    fetchImpl: async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body) });
      return replies.shift();
    }
  });
  let executedCall;
  const answer = await complete(
    { apiKey: "test-key", model: "test-model" },
    [{ role: "user", content: "Find the latest Electron release." }],
    {
      tools: [{ type: "function", function: { name: "duckduckgo_search" } }],
      toolExecutor: async call => {
        executedCall = call;
        return JSON.stringify({ results: [{ title: "Electron", url: "https://example.com" }] });
      }
    }
  );

  assert.equal(answer, "Electron release details [source](https://example.com).");
  assert.equal(executedCall.id, "call-search-1");
  assert.equal(requests.length, 2);
  assert.equal(requests[0].body.tool_choice, "auto");
  assert.equal(requests[1].body.messages.at(-2).tool_calls[0].id, "call-search-1");
  assert.equal(requests[1].body.messages.at(-1).role, "tool");
  assert.match(requests[1].body.messages.at(-1).content, /\"title\":\"Electron\"/);
});

test("empty model output and unsupported tool calls fail explicitly", async () => {
  const empty = createChatCompletionClient({
    endpoint: "https://api.example.test/chat/completions",
    defaultModel: "test-model",
    fetchImpl: async () => jsonResponse({ choices: [{ message: { content: "  " } }] })
  });
  await assert.rejects(
    empty({ apiKey: "test-key" }, [{ role: "user", content: "Make a title" }]),
    /model returned an empty response/
  );

  const unsupported = createChatCompletionClient({
    endpoint: "https://api.example.test/chat/completions",
    defaultModel: "test-model",
    fetchImpl: async () => jsonResponse({ error: { message: "tool calling is unavailable" } }, 400)
  });
  await assert.rejects(
    unsupported(
      { apiKey: "test-key" },
      [{ role: "user", content: "Search the web" }],
      { tools: [{ type: "function" }] }
    ),
    /could not use DuckDuckGo Search/
  );
});

test("Groq rate limit (429) is detected and reported as rate-limited", async () => {
  const requests = [];
  const rateLimited = jsonResponse({ error: { message: "Rate limit reached. Slow down." } }, 429, {
    "retry-after": "5"
  });
  let capturedError;
  const client = createChatCompletionClient({
    endpoint: "https://api.groq.test/chat/completions",
    defaultModel: "test-model",
    fetchImpl: async (url, options) => {
      requests.push(url);
      return rateLimited;
    }
  });
  try {
    await client({ apiKey: "test-key", model: "test-model" }, [{ role: "user", content: "hi" }]);
  } catch (error) {
    capturedError = error;
  }
  assert.ok(capturedError, "Expected a rate-limit error to be thrown");
  assert.equal(capturedError.status, 429);
  assert.equal(capturedError.rateLimited, true);
  assert.equal(capturedError.provider, "Groq");
  assert.match(capturedError.message, /rate limit/i);
  assert.equal(capturedError.retryAfter, 5);
  // Retried up to MAX_ATTEMPTS then stopped: never loops forever.
  assert.equal(requests.length, 3);
});

test("exponential backoff retries a rate-limited request before giving up", async () => {
  const attempts = [];
  const rateLimited = jsonResponse({ error: { message: "Rate limit reached" } }, 429);
  const client = createChatCompletionClient({
    endpoint: "https://api.groq.test/chat/completions",
    defaultModel: "test-model",
    fetchImpl: async () => {
      attempts.push(Date.now());
      return rateLimited;
    }
  });
  await assert.rejects(
    client({ apiKey: "test-key", model: "test-model" }, [{ role: "user", content: "hi" }]),
    /rate limit/i
  );
  assert.equal(attempts.length, 3);
  // Each retry should be spaced further apart than the previous gap (exponential backoff).
  const gap1 = attempts[1] - attempts[0];
  const gap2 = attempts[2] - attempts[1];
  assert.ok(gap1 > 0 && gap2 > gap1, `Expected increasing backoff gaps, got ${gap1}ms then ${gap2}ms`);
});

test("falls back to another provider when the primary is rate limited", async () => {
  const groqCalls = [];
  const fallbackCalls = [];
  let fallbackUsed = null;
  const groqRateLimited = jsonResponse({ error: { message: "Rate limit reached" } }, 429);
  const fallbackOk = jsonResponse({ choices: [{ message: { role: "assistant", content: "Fallback answer" } }] });
  const client = createChatCompletionClient({
    providers: [
      { name: "Groq", endpoint: "https://api.groq.test/chat/completions", defaultModel: "groq-model", isFallback: false },
      { name: "OpenAI-compatible", endpoint: "https://api.fallback.test/chat/completions", defaultModel: "fallback-model", isFallback: true }
    ],
    fetchImpl: async (url, options) => {
      if (url.includes("groq")) {
        groqCalls.push(url);
        return groqRateLimited;
      }
      fallbackCalls.push(url);
      return fallbackOk;
    },
    onFallback: name => {
      fallbackUsed = name;
    }
  });
  const answer = await client(
    { apiKey: "test-key", model: "groq-model" },
    [{ role: "user", content: "hi" }]
  );
  assert.equal(answer, "Fallback answer");
  assert.equal(groqCalls.length, 3);
  assert.equal(fallbackCalls.length, 1);
  assert.equal(fallbackUsed, "OpenAI-compatible");
});

test("non-rate-limit errors do not fall back to another provider", async () => {
  const groqCalls = [];
  const fallbackCalls = [];
  const unauthorized = jsonResponse({ error: { message: "Invalid API key" } }, 401);
  const client = createChatCompletionClient({
    providers: [
      { name: "Groq", endpoint: "https://api.groq.test/chat/completions", defaultModel: "test-model", isFallback: false },
      { name: "OpenAI-compatible", endpoint: "https://api.fallback.test/chat/completions", defaultModel: "test-model", isFallback: true }
    ],
    fetchImpl: async (url, options) => {
      if (url.includes("groq")) {
        groqCalls.push(url);
        return unauthorized;
      }
      fallbackCalls.push(url);
      return jsonResponse({ choices: [{ message: { role: "assistant", content: "x" } }] });
    }
  });
  await assert.rejects(
    client({ apiKey: "bad", model: "test-model" }, [{ role: "user", content: "hi" }]),
    /Invalid Groq API key/
  );
  assert.equal(groqCalls.length, 1);
  assert.equal(fallbackCalls.length, 0);
});
