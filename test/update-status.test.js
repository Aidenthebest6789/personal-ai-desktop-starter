const assert = require("node:assert/strict");
const test = require("node:test");
const { formatReleaseNotes, getUpdateCheckStatus } = require("../src/update-status");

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

test("release notes are returned as safe plain text for the What's new panel", () => {
  assert.equal(
    formatReleaseNotes([
      { version: "1.0.5", note: "Improved settings saves." },
      { version: "1.0.4", note: "Fixed update checks." }
    ]),
    "v1.0.5\nImproved settings saves.\n\nv1.0.4\nFixed update checks."
  );
});

test("GitHub HTML release notes become readable text with links and bullets", () => {
  assert.equal(
    formatReleaseNotes(
      '<p><strong>Full Changelog</strong>: <a class="commit-link" href="https://github.com/example/compare/v1.0.9...v1.0.10"><tt>v1.0.9...v1.0.10</tt></a></p>'
    ),
    "Full Changelog: v1.0.9...v1.0.10 (https://github.com/example/compare/v1.0.9...v1.0.10)"
  );
  assert.equal(
    formatReleaseNotes("<ul><li>Branded &amp; polished</li><li>Updated &#10003;</li></ul>"),
    "- Branded & polished\n- Updated ✓"
  );
});
