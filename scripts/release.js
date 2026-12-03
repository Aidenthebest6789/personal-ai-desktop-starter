const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");
const asar = require("@electron/asar");

const root = path.resolve(__dirname, "..");
const packageJson = require(path.join(root, "package.json"));
const repository = "Aidenthebest6789/personal-ai-desktop-starter";
const version = process.argv[2];

function run(command, args, capture = false) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    shell: process.platform === "win32" && command === "npm",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit"
  });
  if (result.error) throw new Error(`${command} could not run: ${result.error.message}`);
  if (result.status !== 0) {
    const details = capture ? `${result.stdout || ""}${result.stderr || ""}`.trim() : "";
    throw new Error(`${command} ${args.join(" ")} failed${details ? `:\n${details}` : "."}`);
  }
  return capture ? result.stdout.trim() : "";
}

function versionParts(value) {
  if (!/^\d+\.\d+\.\d+$/.test(value || "")) return null;
  return value.split(".").map(Number);
}

function validatePackagedStorage() {
  const sourcePath = path.join(root, "src", "storage.js");
  const archivePath = path.join(root, "dist", "win-unpacked", "resources", "app.asar");
  const source = fs.readFileSync(sourcePath, "utf8");
  const packaged = asar.extractFile(archivePath, "src/storage.js").toString("utf8");

  if (packaged !== source) {
    throw new Error("The packaged storage.js does not match src/storage.js.");
  }
  try {
    new vm.Script(packaged, { filename: "src/storage.js" });
  } catch (error) {
    throw new Error(`The packaged storage.js is invalid: ${error.message}`, { cause: error });
  }
}

function validatePackagedIcon() {
  const sourcePath = path.join(root, "src", "assets", "personal-ai-app-icon.ico");
  const packagedPath = path.join(root, "dist", "win-unpacked", "resources", "personal-ai-app-icon-v2.ico");
  const source = fs.readFileSync(sourcePath);
  const packaged = fs.readFileSync(packagedPath);
  if (!source.equals(packaged)) {
    throw new Error("The packaged shortcut icon does not match src/assets/personal-ai-app-icon.ico.");
  }

  const installerScript = fs.readFileSync(path.join(root, "build", "installer.nsh"), "utf8");
  const resourcePath = '$INSTDIR\\resources\\personal-ai-app-icon-v2.ico';
  const references = installerScript.split(resourcePath).length - 1;
  if (references !== 2) {
    throw new Error("The installer must set the bundled icon on both shortcuts.");
  }
}

function formatReleaseNotes(version, subjects) {
  const changes = subjects
    .split(/\r?\n/)
    .map(subject => subject.trim())
    .filter(subject => subject && !/^Release v\d+\.\d+\.\d+$/.test(subject));
  const bullets = changes.length
    ? changes.map(subject => `- ${subject}`).join("\n")
    : "- Maintenance and reliability improvements.";

  return `## What's new in Personal AI ${version}\n\n${bullets}`;
}

function main() {
  const nextVersion = versionParts(version);
  const currentVersion = versionParts(packageJson.version);
  if (!nextVersion || !currentVersion) {
    throw new Error("Provide a release version in major.minor.patch format, such as 1.0.2.");
  }
  const firstDifference = nextVersion.findIndex((part, index) => part !== currentVersion[index]);
  const isOlder = firstDifference !== -1 && nextVersion[firstDifference] < currentVersion[firstDifference];
  if (isOlder) throw new Error(`Version ${version} must not be older than ${packageJson.version}.`);
  const initialRelease = firstDifference === -1;

  const status = run("git", ["status", "--porcelain"], true);
  if (status) throw new Error("Commit or discard all existing changes before publishing a release.");
  const previousTag = run("git", ["describe", "--tags", "--abbrev=0"], true);
  const releaseNotes = formatReleaseNotes(
    version,
    run("git", ["log", `${previousTag}..HEAD`, "--format=%s"], true)
  );
  const origin = run("git", ["remote", "get-url", "origin"], true);
  if (!origin.toLowerCase().includes(repository.toLowerCase())) {
    throw new Error(`The origin remote must point to https://github.com/${repository}.`);
  }
  run("gh", ["auth", "status"]);
  const visibility = run("gh", ["repo", "view", repository, "--json", "visibility", "--jq", ".visibility"], true);
  if (visibility !== "PUBLIC") {
    throw new Error("The GitHub Releases repository must be public so installed apps can update without a token.");
  }

  if (!initialRelease) run("npm", ["version", version, "--no-git-tag-version"]);
  run("npm", ["test"]);
  run("npm", ["run", "build"]);
  validatePackagedStorage();
  validatePackagedIcon();

  const installer = "dist/Personal-AI-App-Setup.exe";
  const artifacts = [
    installer,
    `${installer}.blockmap`,
    "dist/latest.yml"
  ];
  for (const artifact of artifacts) {
    if (!fs.existsSync(path.join(root, artifact))) {
      throw new Error(`Build output is missing ${artifact}.`);
    }
  }
  const updateMetadata = fs.readFileSync(path.join(root, "dist", "latest.yml"), "utf8");
  const installerName = path.basename(installer);
  if (!updateMetadata.includes(`url: ${installerName}`) || !updateMetadata.includes(`path: ${installerName}`)) {
    throw new Error("The update metadata does not point to the installer asset.");
  }

  const tag = `v${version}`;
  run("git", ["add", "package.json", "package-lock.json"]);
  if (!initialRelease) {
    run("git", [
      "commit",
      "-m",
      `Release ${tag}\n\nCo-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`
    ]);
  }
  run("git", ["tag", "-a", tag, "-m", `Release ${tag}`]);
  run("git", ["push", "origin", "HEAD"]);
  run("git", ["push", "origin", tag]);
  run("gh", [
    "release",
    "create",
    tag,
    ...artifacts,
    "--title",
    `Personal AI ${tag}`,
    "--notes",
    releaseNotes,
    "--latest"
  ]);
  console.log(`Published ${tag}. Installed copies will find it on their next update check.`);
}

try {
  main();
} catch (error) {
  console.error(`Release failed: ${error.message}`);
  process.exitCode = 1;
}
