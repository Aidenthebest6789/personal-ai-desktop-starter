function getUpdateCheckStatus(result) {
  if (!result) {
    return { status: "error", message: "Update checks are unavailable in this build." };
  }

  const version = result.updateInfo?.version;
  if (result.isUpdateAvailable) {
    return {
      status: "available",
      version,
      message: version ? `Version ${version} is available.` : "An update is available."
    };
  }

  return {
    status: "current",
    version,
    message: version ? `You’re up to date (version ${version}).` : "You’re up to date."
  };
}

module.exports = { getUpdateCheckStatus };
