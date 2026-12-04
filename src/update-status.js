"use strict";

const NAMED_ENTITIES = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: "\"",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
  times: "×"
};

const LINK_PATTERN = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
const SAFE_LINK_PATTERN = /^(?:https?:|mailto:)/i;

function decodeEntities(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]*);/gi, (entity, body) => {
    if (body[0] !== "#") return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
    const hex = body[1].toLowerCase() === "x";
    const codePoint = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
    const valid = Number.isInteger(codePoint) &&
      codePoint > 0 &&
      codePoint <= 0x10ffff &&
      !(codePoint >= 0xd800 && codePoint <= 0xdfff);
    return valid ? String.fromCodePoint(codePoint) : entity;
  });
}

function getHref(attributes) {
  const match = attributes.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
  return match ? (match[1] ?? match[2] ?? match[3] ?? "").trim() : "";
}

// Links are rewritten as "label (url)". Entities stay encoded here and are decoded
// once at the end, so encoded markup such as &lt;b&gt; is never decoded twice.
function replaceLinks(html) {
  return html.replace(LINK_PATTERN, (_match, attributes, inner) => {
    const href = getHref(attributes);
    const label = inner.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
    const decodedHref = decodeEntities(href);
    if (!SAFE_LINK_PATTERN.test(decodedHref)) return label;
    if (!label) return href;
    if (decodeEntities(label) === decodedHref) return label;
    return `${label} (${href})`;
  });
}

function htmlToText(value) {
  if (typeof value !== "string" || !value) return "";

  return decodeEntities(
    replaceLinks(value.replace(/\r\n?/g, "\n"))
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<\/li\s*>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|ul|ol|h[1-6]|pre|blockquote|tr|table)\s*>/gi, "\n")
      .replace(/<[^>]*>/g, "")
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function formatReleaseNotes(releaseNotes) {
  if (typeof releaseNotes === "string") return htmlToText(releaseNotes);
  if (!Array.isArray(releaseNotes)) return "";

  return releaseNotes
    .map(item => {
      const rawNote = typeof item === "string" ? item : item?.note;
      const note = typeof rawNote === "string" ? htmlToText(rawNote) : "";
      if (!note) return "";
      const version = typeof item === "object" && item?.version ? String(item.version) : "";
      if (!version) return note;
      return `${/^v/i.test(version) ? version : `v${version}`}\n${note}`;
    })
    .filter(Boolean)
    .join("\n\n");
}

function getUpdateCheckStatus(result) {
  if (!result) {
    return { status: "error", message: "Update checks are unavailable in this build." };
  }

  const version = result.updateInfo?.version;
  const releaseNotes = formatReleaseNotes(result.updateInfo?.releaseNotes);
  const status = result.isUpdateAvailable
    ? {
        status: "available",
        version,
        message: version ? `Version ${version} is available.` : "An update is available."
      }
    : {
        status: "current",
        version,
        message: version ? `You’re up to date (version ${version}).` : "You’re up to date."
      };
  if (releaseNotes) status.releaseNotes = releaseNotes;
  return status;
}

module.exports = { getUpdateCheckStatus, formatReleaseNotes };