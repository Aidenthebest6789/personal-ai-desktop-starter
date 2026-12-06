"use strict";

const EMPTY_RESPONSE_MESSAGE = "The model returned an empty response.";
const TITLE_ERROR_MESSAGE = "The model did not return a usable conversation title.";
const REFUSAL_MESSAGE_PREFIX = "The model declined to respond: ";
const MAX_TITLE_CHARS = 60;
const MIN_WORD_BREAK_RATIO = 0.5; // don't cut a long title earlier than this fraction just to land on a word boundary

const TEXT_PART_TYPES = new Set(["text", "output_text"]);

// Reasoning models (e.g. on Groq) can put their chain of thought inline in the content.
const REASONING_BLOCK = /<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi;
const ORPHAN_REASONING_CLOSE = /^[\s\S]*<\/(?:think|thinking|reasoning)>/i;
const UNCLOSED_REASONING = /<(?:think|thinking|reasoning)>[\s\S]*$/i;

// Characters that are invisible but only pad or spoof a title: soft hyphen, zero-width space,
// bidi embedding/override/isolate controls, word joiner and invisible operators, and the BOM.
// ZWNJ/ZWJ (U+200C/U+200D) are kept on purpose: Persian, Indic scripts and emoji sequences need them.
const INVISIBLE_CHARS = /[\u00AD\u200B\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const EDGE_JUNK = /^[\s\u200C\u200D]+|[\s\u200C\u200D]+$/g; // joiners mean nothing at the edges of a title

const CODE_FENCE_LINE = /^(?:`{3,}|~{3,})\s*[\w+#.-]*$/;
const LABEL_LINE = /[:：][\s*_`"'“”‘’]*$/; // e.g. "Here's a title for this chat:"

const TITLE_PREFIX = /^(?:conversation\s+)?title\s*[:：]\s*/i;
const TITLE_LEADING_MARKUP = /^(?:[\s#>*•·\-–—_`]+|\d{1,2}[.)]\s+)/;
const TITLE_LEADING_QUOTES = /^["'`“”„‘’«»「」『』]+/;
const TITLE_TRAILING = /[\s"'`“”„‘’«»「」『』.。:：;,，…]+$/;
const TITLE_TRAILING_PUNCT = /[\s.。:：;,，…]+$/; // TITLE_TRAILING without the quote characters
const QUOTE_FAMILIES = ['"', "'", "“”„", "‘’", "«»", "「」", "『』"];

// The placeholder as it looks after title cleanup strips trailing punctuation.
const PLACEHOLDER_TITLE = EMPTY_RESPONSE_MESSAGE.replace(TITLE_TRAILING, "").toLowerCase();

const graphemeSegmenter =
  typeof Intl === "object" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

/**
 * Error thrown for unusable model output. `code` is one of
 * "EMPTY_RESPONSE", "MODEL_REFUSAL" or "INVALID_TITLE", so callers can branch
 * without matching on message text. Messages are unchanged from earlier versions.
 */
class ModelResponseError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

function stripReasoning(text) {
  return text
    .replace(REASONING_BLOCK, "")
    .replace(ORPHAN_REASONING_CLOSE, "")
    .replace(UNCLOSED_REASONING, "");
}

function partToText(part) {
  if (typeof part === "string") return part;
  if (!part || !TEXT_PART_TYPES.has(part.type)) return "";
  if (typeof part.text === "string") return part.text;
  return typeof part.text?.value === "string" ? part.text.value : ""; // Assistants-style { text: { value } }
}

function contentToText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map(partToText).filter(Boolean).join("\n");
}

function getRefusal(message) {
  if (typeof message?.refusal === "string" && message.refusal.trim()) return message.refusal.trim();
  if (!Array.isArray(message?.content)) return "";
  for (const part of message.content) {
    if (part?.type === "refusal" && typeof part.refusal === "string" && part.refusal.trim()) {
      return part.refusal.trim();
    }
  }
  return "";
}

/**
 * Returns the visible assistant text from a chat message (string or content-part array),
 * with inline reasoning removed. Throws ModelResponseError if there is none.
 */
function extractAssistantText(message) {
  const text = stripReasoning(contentToText(message?.content).replace(/\r\n?/g, "\n")).trim();
  if (text) return text;

  const refusal = getRefusal(message);
  if (refusal) throw new ModelResponseError(`${REFUSAL_MESSAGE_PREFIX}${refusal}`, "MODEL_REFUSAL");
  throw new ModelResponseError(EMPTY_RESPONSE_MESSAGE, "EMPTY_RESPONSE");
}

function splitGraphemes(text) {
  if (!graphemeSegmenter) return Array.from(text);
  return Array.from(graphemeSegmenter.segment(text), part => part.segment);
}

function resolveMaxLength(value) {
  return Number.isInteger(value) && value >= 2 ? value : MAX_TITLE_CHARS;
}

// Truncates by grapheme (never splits emoji, ZWJ sequences or combining marks), preferring a word boundary.
function truncateTitle(title, limit) {
  // UTF-16 length is an upper bound on the grapheme count, so short titles skip segmentation.
  if (title.length <= limit) return title;
  const graphemes = splitGraphemes(title);
  if (graphemes.length <= limit) return title;

  const head = graphemes.slice(0, limit - 1);
  const lastSpace = head.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(limit * MIN_WORD_BREAK_RATIO) ? head.slice(0, lastSpace) : head;
  return `${cut.join("").replace(TITLE_TRAILING, "")}…`;
}

// Drops a trailing quote only when it is stray (odd count within its quote family), so
// `Explaining the "foo"` keeps its closing quote while `"Foo."` still loses its wrapper.
function stripUnbalancedTrailingQuote(text) {
  const last = text.slice(-1);
  if (!last) return text;
  const family = QUOTE_FAMILIES.find(chars => chars.includes(last));
  if (!family) return text;

  let count = 0;
  for (const char of text) if (family.includes(char)) count++;
  return count % 2 === 1 ? text.slice(0, -1) : text;
}

function stripTrailing(text) {
  let result = text;
  for (;;) {
    const next = stripUnbalancedTrailingQuote(result.replace(TITLE_TRAILING_PUNCT, ""));
    if (next === result) return result;
    result = next;
  }
}

function cleanTitleLine(line) {
  let title = line.replace(/\*\*|__|`/g, "");
  // Markup, prefixes and quotes can nest (e.g. `## **Title:** "Foo"`), so repeat until stable.
  for (let pass = 0; pass < 5; pass++) {
    const next = stripTrailing(
      title
        .replace(TITLE_LEADING_MARKUP, "")
        .replace(TITLE_PREFIX, "")
        .replace(TITLE_LEADING_QUOTES, "")
    ).trim();
    if (next === title) break;
    title = next;
  }
  return title;
}

/**
 * Turns raw model output into a single-line conversation title (max 60 characters by default).
 * Skips code fences, bare labels ("Title:") and lead-in lines ("Here's a title:") to find the
 * first real line. Throws ModelResponseError("INVALID_TITLE") if nothing usable is found.
 *
 * @param {unknown} value Raw model output.
 * @param {{ maxLength?: number }} [options] Maximum title length in characters (default 60).
 */
function normalizeConversationTitle(value, options) {
  const invalid = () => new ModelResponseError(TITLE_ERROR_MESSAGE, "INVALID_TITLE");
  if (typeof value !== "string") throw invalid();

  const limit = resolveMaxLength(options?.maxLength);
  const lines = stripReasoning(value)
    .normalize("NFC")
    .replace(INVISIBLE_CHARS, "")
    .replace(CONTROL_CHARS, " ")
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  let fallback = "";
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (CODE_FENCE_LINE.test(line)) continue;

    const title = truncateTitle(cleanTitleLine(line).replace(/\s+/g, " ").replace(EDGE_JUNK, ""), limit);
    if (!title) continue;
    if (title.toLowerCase() === PLACEHOLDER_TITLE) throw invalid();

    // A line ending in ":" with more text after it is a lead-in, not the title. Keep it only as a last resort.
    if (LABEL_LINE.test(line) && index < lines.length - 1) {
      if (!fallback) fallback = title;
      continue;
    }
    return title;
  }

  if (fallback) return fallback;
  throw invalid();
}

module.exports = { extractAssistantText, normalizeConversationTitle, stripReasoning, ModelResponseError };