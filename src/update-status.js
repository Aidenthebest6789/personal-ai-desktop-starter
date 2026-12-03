function htmlToText(value) {
  const namedEntities = {
    amp: "&",
    apos: "'",
    gt: ">",
    hellip: "…",
    lt: "<",
    mdash: "—",
    nbsp: " ",
    ndash: "–",
    quot: "\"",
    rsquo: "’"
  };
  const withLinks = value.replace(
    /<a\b[^>]*\bhref=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi,
    (_match, _quote, href, label) => `${label} (${href})`
  );

  return withLinks
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/li>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|ul|ol|h[1-6]|pre|blockquote)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, value) => {
      if (value[0] !== "#") return namedEntities[value.toLowerCase()] || entity;
      const codePoint = Number.parseInt(value.slice(value[1].toLowerCase() === "x" ? 2 : 1), value[1].toLowerCase() === "x" ? 16 : 10);
      return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : entity;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function formatReleaseNotes(releaseNotes) {
  if (typeof releaseNotes === "string") return htmlToText(releaseNotes);
  if (!Array.isArray(releaseNotes)) return "";

  return releaseNotes
    .map(item => {
      const note = typeof item?.note === "string" ? htmlToText(item.note) : "";
      if (!note) return "";
      return item.version ? `v${item.version}\n${note}` : note;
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
  if (result.isUpdateAvailable) {
    const status = {
      status: "available",
      version,
      message: version ? `Version ${version} is available.` : "An update is available."
    };
    if (releaseNotes) status.releaseNotes = releaseNotes;
    return status;
  }

  const status = {
    status: "current",
    version,
    message: version ? `You’re up to date (version ${version}).` : "You’re up to date."
  };
  if (releaseNotes) status.releaseNotes = releaseNotes;
  return status;
}

module.exports = { getUpdateCheckStatus, formatReleaseNotes };
