const { extractAssistantText } = require("./chat-response");

function createChatCompletionClient({
  endpoint,
  defaultModel,
  fetchImpl = globalThis.fetch
}) {
  if (typeof endpoint !== "string" || !endpoint.trim()) {
    throw new Error("A chat completion endpoint is required.");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch is not available for chat completions.");
  }

  return async function requestChatCompletion(
    settings,
    messages,
    { temperature = 0.7, maxTokens = 2048, tools, toolExecutor } = {}
  ) {
    const transcript = [...messages];
    let toolRounds = 0;
    while (true) {
      const requestBody = {
        model: settings.model || defaultModel,
        messages: transcript,
        temperature,
        max_tokens: maxTokens
      };
      if (tools?.length) {
        requestBody.tools = tools;
        requestBody.tool_choice = "auto";
      }
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${settings.apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(requestBody)
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) {
          throw new Error("Invalid Groq API key. Check your key in Settings.");
        }
        if (response.status === 429) {
          throw new Error("Groq rate limit reached. Wait for your limit to reset or check your Groq usage.");
        }
        if (tools?.length && response.status === 400) {
          throw new Error(`The selected Groq model could not use DuckDuckGo Search: ${data?.error?.message || "model tool calling is unavailable."}`);
        }
        throw new Error(data?.error?.message || `Groq request failed (${response.status}).`);
      }

      const message = data?.choices?.[0]?.message;
      if (!message || typeof message !== "object") {
        throw new Error("The model returned no response message.");
      }
      const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      if (!toolCalls.length) return extractAssistantText(message);
      if (!tools?.length || typeof toolExecutor !== "function") {
        throw new Error("The model requested a tool that is not available.");
      }
      if (toolCalls.length > 3 || toolRounds >= 3) {
        throw new Error("The assistant exceeded the allowed number of web searches.");
      }

      transcript.push({
        role: "assistant",
        content: typeof message.content === "string" ? message.content : null,
        tool_calls: toolCalls
      });
      for (const call of toolCalls) {
        if (!call || typeof call.id !== "string" || !call.id) {
          throw new Error("The model returned a tool call without an ID.");
        }
        const content = await toolExecutor(call);
        if (typeof content !== "string") {
          throw new Error("The tool returned an invalid response.");
        }
        transcript.push({
          role: "tool",
          tool_call_id: call.id,
          content
        });
      }
      toolRounds++;
    }
  };
}

module.exports = { createChatCompletionClient };
