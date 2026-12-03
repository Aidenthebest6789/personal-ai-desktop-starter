const assert = require("node:assert/strict");
const test = require("node:test");
const { createChatCompletionClient } = require("../src/chat-completion");

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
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
