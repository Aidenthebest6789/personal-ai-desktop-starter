"use strict";

const NAMED_ENTITIES = Object.freeze({
  amp: "&", apos: "'", gt: ">", lt: "<", quot: "\"", nbsp: " ",
  hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  laquo: "«", raquo: "»", bull: "•", middot: "·", copy: "©", reg: "®", trade: "™", times: "×",
  deg: "°", plusmn: "±", euro: "€", pound: "£", yen: "¥", larr: "←", rarr: "→"
});
const MAX_CODE_POINT = 0x10ffff;
const ENTITY_PATTERN = /&(#x[\da-f]+|#\d+|[a-z][a-z\d]*);/gi;
const LINK_PATTERN = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
const HREF_PATTERN = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;
const SAFE_LINK_PATTERN = /^(?:https?:|mailto:)/i;
const COMMENT_PATTERN = /<!--[\s\S]*?-->/g;
const SCRIPT_STYLE_PATTERN = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const LIST_ITEM_OPEN_PATTERN = /<li\b[^>]*>/gi;
const LIST_ITEM_CLOSE_PATTERN = /<\/li\s*>/gi;
const LINE_BREAK_PATTERN = /<br\s*\/?>/gi;
const BLOCK_CLOSE_PATTERN = /<\/(?:p|div|ul|ol|h[1-6]|pre|blockquote|tr|table)\s*>/gi;
const CELL_CLOSE_PATTERN = /<\/t[dh]\s*>/gi;
const TAG_PATTERN = /<[^>]*>/g;

function isValidCodePoint(codePoint) {
  return Number.isInteger(codePoint) && codePoint > 0 && codePoint <= MAX_CODE_POINT &&
    !(codePoint >= 0xd800 && codePoint <= 0xdfff);
}
function decodeEntities(text) {
  return text.replace(ENTITY_PATTERN, (entity, body) => {
    if (body[0] !== "#") {
      const key = body.toLowerCase();
      return Object.hasOwn(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : entity;
    }
    const hex = body[1].toLowerCase() === "x";
    const codePoint = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
    return isValidCodePoint(codePoint) ? String.fromCodePoint(codePoint) : entity;
  });
}
function getHref(attributes) {
  const match = attributes.match(HREF_PATTERN);
  return match ? (match[1] ?? match[2] ?? match[3] ?? "").trim() : "";
}
function replaceLinks(html) {
  return html.replace(LINK_PATTERN, (_match, attributes, inner) => {
    const href = getHref(attributes);
    const label = inner.replace(TAG_PATTERN, "").replace(/\s+/g, " ").trim();
    const decodedHref = decodeEntities(href);
    if (!SAFE_LINK_PATTERN.test(decodedHref)) return label;
    if (!label) return href;
    if (decodeEntities(label) === decodedHref) return label;
    return `${label} (${href})`;
  });
}
function htmlToText(value) {
  if (typeof value !== "string" || !value) return "";
  const cleaned = value.replace(/\r\n?/g, "\n").replace(COMMENT_PATTERN, "").replace(SCRIPT_STYLE_PATTERN, "");
  return decodeEntities(
    replaceLinks(cleaned)
      .replace(LIST_ITEM_OPEN_PATTERN, "\n- ")
      .replace(LIST_ITEM_CLOSE_PATTERN, "")
      .replace(LINE_BREAK_PATTERN, "\n")
      .replace(CELL_CLOSE_PATTERN, " ")
      .replace(BLOCK_CLOSE_PATTERN, "\n")
      .replace(TAG_PATTERN, "")
  ).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
function formatReleaseNotes(releaseNotes) {
  if (typeof releaseNotes === "string") return htmlToText(releaseNotes);
  if (!Array.isArray(releaseNotes)) return "";
  return releaseNotes.map(item => {
      const rawNote = typeof item === "string" ? item : item?.note;
      const note = typeof rawNote === "string" ? htmlToText(rawNote) : "";
      if (!note) return "";
      const version = typeof item === "object" && item?.version ? String(item.version) : "";
      if (!version) return note;
      return `${/^v/i.test(version) ? version : `v${version}`}\n${note}`;
    }).filter(Boolean).join("\n\n");
}
function getUpdateCheckStatus(result) {
  if (!result) return { status: "error", message: "Update checks are unavailable in this build." };
  const version = result.updateInfo?.version;
  const releaseNotes = formatReleaseNotes(result.updateInfo?.releaseNotes);
  const status = result.isUpdateAvailable
    ? { status: "available", version, message: version ? `Version ${version} is available.` : "An update is available." }
    : { status: "current", version, message: version ? `You’re up to date (version ${version}).` : "You’re up to date." };
  if (releaseNotes) status.releaseNotes = releaseNotes;
  return status;
}
module.exports = { getUpdateCheckStatus, formatReleaseNotes, htmlToText };