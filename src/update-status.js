function formatReleaseNotes(releaseNotes) {
  if (typeof releaseNotes === "string") return releaseNotes.trim();
  if (!Array.isArray(releaseNotes)) return "";

  return releaseNotes
    .map(item => {
      const note = typeof item?.note === "string" ? item.note.trim() : "";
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
