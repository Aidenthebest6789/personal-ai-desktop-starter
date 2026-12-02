const assert = require("node:assert/strict");
const test = require("node:test");
const { getUpdateCheckStatus } = require("../src/update-status");

test("available update result carries the version for the download action", () => {
  assert.deepEqual(
    getUpdateCheckStatus({
      isUpdateAvailable: true,
      updateInfo: { version: "1.0.4" }
    }),
    {
      status: "available",
      version: "1.0.4",
      message: "Version 1.0.4 is available."
    }
  );
});

test("current version result clears the update action", () => {
  assert.deepEqual(
    getUpdateCheckStatus({
      isUpdateAvailable: false,
      updateInfo: { version: "1.0.3" }
    }),
    {
      status: "current",
      version: "1.0.3",
      message: "You’re up to date (version 1.0.3)."
    }
  );
});

test("missing updater result is an explicit error", () => {
  assert.deepEqual(getUpdateCheckStatus(null), {
    status: "error",
    message: "Update checks are unavailable in this build."
  });
});
