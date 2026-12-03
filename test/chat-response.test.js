const assert = require("node:assert/strict");
const test = require("node:test");
const { extractAssistantText, normalizeConversationTitle } = require("../src/chat-response");

test("empty assistant content is an error instead of user-visible text", () => {
  assert.throws(
    () => extractAssistantText({ content: null }),
    /model returned an empty response/
  );
  assert.throws(
    () => extractAssistantText({ content: "  \n " }),
    /model returned an empty response/
  );
  assert.equal(extractAssistantText({ content: "  A useful answer  " }), "A useful answer");
});

test("assistant text content blocks are extracted", () => {
  assert.equal(extractAssistantText({
    content: [
      { type: "text", text: "A title" },
      { type: "image", image_url: "ignored" },
      { type: "text", text: "for a chat" }
    ]
  }), "A title\nfor a chat");
});

test("empty model output and the former placeholder cannot become conversation titles", () => {
  assert.throws(() => normalizeConversationTitle(""), /usable conversation title/);
  assert.throws(
    () => normalizeConversationTitle("The model returned an empty response."),
    /usable conversation title/
  );
  assert.equal(normalizeConversationTitle("Title: \"Debugging Electron updates\""), "Debugging Electron updates");
});
