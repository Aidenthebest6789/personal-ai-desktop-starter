"use strict";

const EMPTY_RESPONSE_MESSAGE = "The model returned an empty response.";
const TITLE_ERROR_MESSAGE = "The model did not return a usable conversation title.";
const MAX_TITLE_CHARS = 60;
const MIN_WORD_BREAK = 30; // don't cut a long title earlier than this just to land on a word boundary

const TEXT_PART_TYPES = new Set(["text", "output_text"]);

// Reasoning models (e.g. on Groq) can put their chain of thought inline in the content.
const REASONING_BLOCK = /<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi;
const ORPHAN_REASONING_CLOSE = /^[\s\S]*<\/(?:think|thinking|reasoning)>/i;
const UNCLOSED_REASONING = /<(?:think|thinking|reasoning)>[\s\S]*$/i;

const INVISIBLE_CHARS = /[\u200B-\u200D\u2060\uFEFF]/g;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

const TITLE_PREFIX = /^(?:conversation\s+)?title\s*[:：]\s*/i;
const TITLE_LEADING_MARKUP = /^(?:[\s#>*•·\-–—_`]+|\d{1,2}[.)]\s+)/;
const TITLE_LEADING_QUOTES = /^["'`“”„‘’«»「」『』]+/;
const TITLE_TRAILING = /[\s"'`“”„‘’«»「」『』.。:：;,，…]+$/;

// The placeholder as it looks after title cleanup strips trailing punctuation.
const PLACEHOLDER_TITLE = EMPTY_RESPONSE_MESSAGE.replace(TITLE_TRAILING, "").toLowerCase();

function stripReasoning(text) {
  return text
    .replace(REASONING_BLOCK, "")
    .replace(ORPHAN_REASONING_CLOSE, "")
    .replace(UNCLOSED_REASONING, "");
}

function contentToText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map(part => {
      if (typeof part === "string") return part;
      return part && TEXT_PART_TYPES.has(part.type) && typeof part.text === "string" ? part.text : "";
    })
    .filter(Boolean)
    .join("\n");
}

function extractAssistantText(message) {
  const text = stripReasoning(contentToText(message?.content).replace(/\r\n?/g, "\n")).trim();
  if (text) return text;

  if (typeof message?.refusal === "string" && message.refusal.trim()) {
    throw new Error(`The model declined to respond: ${message.refusal.trim()}`);
  }
  throw new Error(EMPTY_RESPONSE_MESSAGE);
}

// Truncates by code point (never splits emoji/surrogate pairs), preferring a word boundary.
function truncateTitle(title) {
  const characters = Array.from(title);
  if (characters.length <= MAX_TITLE_CHARS) return title;

  const head = characters.slice(0, MAX_TITLE_CHARS - 1).join("");
  const lastSpace = head.lastIndexOf(" ");
  const cut = lastSpace >= MIN_WORD_BREAK ? head.slice(0, lastSpace) : head;
  return `${cut.replace(TITLE_TRAILING, "")}…`;
}

function cleanTitleLine(line) {
  let title = line.replace(/\*\*|__|`/g, "");
  // Markup, prefixes and quotes can nest (e.g. `## **Title:** "Foo"`), so repeat until stable.
  for (let pass = 0; pass < 5; pass++) {
    const next = title
      .replace(TITLE_LEADING_MARKUP, "")
      .replace(TITLE_PREFIX, "")
      .replace(TITLE_LEADING_QUOTES, "")
      .replace(TITLE_TRAILING, "")
      .trim();
    if (next === title) break;
    title = next;
  }
  return title;
}

function normalizeConversationTitle(value) {
  if (typeof value !== "string") throw new Error(TITLE_ERROR_MESSAGE);

  const cleaned = stripReasoning(value).replace(INVISIBLE_CHARS, "").replace(CONTROL_CHARS, " ");
  const firstLine = cleaned.split(/\r?\n/).find(line => line.trim()) ?? "";
  const title = truncateTitle(cleanTitleLine(firstLine).replace(/\s+/g, " ").trim());

  if (!title || title.toLowerCase() === PLACEHOLDER_TITLE) {
    throw new Error(TITLE_ERROR_MESSAGE);
  }
  return title;
}

module.exports = { extractAssistantText, normalizeConversationTitle, stripReasoning };