function extractAssistantText(message) {
  const content = typeof message?.content === "string"
    ? message.content
    : Array.isArray(message?.content)
      ? message.content
        .filter(part => part && part.type === "text" && typeof part.text === "string")
        .map(part => part.text)
        .join("\n")
      : "";
  const text = content.trim();
  if (!text) throw new Error("The model returned an empty response.");
  return text;
}

function normalizeConversationTitle(value) {
  if (typeof value !== "string") {
    throw new Error("The model did not return a usable conversation title.");
  }
  const title = value
    .split(/\r?\n/, 1)[0]
    .replace(/^\s*(?:title:\s*)?/i, "")
    .replace(/^\s*[#>*•-]+\s*/, "")
    .replace(/^[\"'`“”]+|[\"'`“”]+\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  if (!title || title.toLowerCase() === "the model returned an empty response.") {
    throw new Error("The model did not return a usable conversation title.");
  }
  return title;
}

module.exports = { extractAssistantText, normalizeConversationTitle };
