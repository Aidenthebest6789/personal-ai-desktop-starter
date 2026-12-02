# GitHub Repository and Updates: PowerShell Commands

This project already contains the app and updater code. Do not create a second copy of the app code: publish the existing `Personal-AI` project folder to the GitHub repository.

## Repository details

- GitHub account: `Aidenthebest6789`
- Repository name: `personal-ai-desktop-starter`
- Visibility: **Public**
- Repository URL: <https://github.com/Aidenthebest6789/personal-ai-desktop-starter>
- Do not add a README, `.gitignore`, or license when creating the GitHub repository. The local project already has its own files.

The repository must be public so the installed app can check and download release assets without a private token. Never put a Groq API key, GitHub token, or signing certificate in this repository.

## Files and folders to publish

Open this `Personal-AI` folder in VS Code:

```text
C:\Users\aiden\Personal-AI-Desktop-Starter\Personal-AI
```

The source-control project should include these files and folders:

```text
Personal-AI/
  .gitignore
  .vscode/
    tasks.json
  Instructions/
    README.md
  scripts/
    release.js
  src/
    index.html
    main.js
    preload.js
    renderer.js
    storage.js
    styles.css
  test/
    storage.test.js
  package.json
  package-lock.json
  README.md
```

Do **not** upload or commit `node_modules/` or `dist/`. The project's `.gitignore` excludes both. `dist/` contains generated installers, which are uploaded as GitHub Release assets instead.

Updater code is already in these files:

- `package.json` and `package-lock.json`: updater dependency and GitHub release settings
- `src/main.js`: update checks, download, and install
- `src/preload.js`: safe renderer-to-main update methods
- `src/index.html` and `src/renderer.js`: Settings buttons and update status
- `.vscode/tasks.json` and `scripts/release.js`: VS Code build/release tasks

## 1. Install Git and GitHub CLI

Run these commands in PowerShell:

```powershell
winget install --id Git.Git -e
winget install --id GitHub.cli -e
```

When both installations finish, close and reopen VS Code so its terminal can find the new commands.

## 2. Create and connect the repository

Open the `Personal-AI` folder in VS Code, then open **Terminal → New Terminal**. Run these commands in order:

```powershell
Set-Location 'C:\Users\aiden\Personal-AI-Desktop-Starter\Personal-AI'
gh auth login
```

For `gh auth login`, select GitHub.com and HTTPS, then finish the one-time browser sign-in. Verify the account:

```powershell
gh api user --jq .login
```

It should print `Aidenthebest6789`. Then initialize Git, set a private no-reply commit email, commit the source, and create/push the public repository:

```powershell
git init -b main
$githubId = gh api user --jq .id
git config user.name 'Aidenthebest6789'
git config user.email "$githubId+Aidenthebest6789@users.noreply.github.com"
git add .
git status --short
```

Before committing, confirm `node_modules/` and `dist/` are not listed. Then:

```powershell
git commit -m 'Initial public release' -m 'Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>'
gh repo create Aidenthebest6789/personal-ai-desktop-starter --public --source . --remote origin --push
```

If Git says there is nothing to commit, continue to `gh repo create`. Do not create a README or other files in the new GitHub repository; this local project already has them.

## 3. Publish the first update release

The project is already version `1.0.1`. Run:

```powershell
npm test
npm run build
gh release create v1.0.1 `
  .\dist\Personal-AI-Setup-1.0.1.exe `
  .\dist\Personal-AI-Setup-1.0.1.exe.blockmap `
  .\dist\latest.yml `
  --repo Aidenthebest6789/personal-ai-desktop-starter `
  --title 'Personal AI v1.0.1' `
  --generate-notes `
  --latest
```

The release command creates and publishes the tag and uploads the installer, blockmap, and update manifest. `latest.yml` must be included with that exact name. The app cannot check for updates until this first release exists.

## 4. Publish future updates

Commit your source changes first. Make sure `git status --short` is empty, then run the release command with a higher version:

```powershell
npm run release -- 1.0.2
```

That command updates the version, runs tests, builds the installer, commits the version change, pushes the commit and tag, and publishes all required GitHub Release assets. Use `1.0.3`, `1.1.0`, etc. for later releases. Installed version `1.0.1` can then find `1.0.2` in **Settings → Check for updates**.

## Install and test the updater

The existing `1.0.0` installer does not contain the updater. Install the new `1.0.1` installer after the first release is published. Then install a later release (for example `1.0.2`) and check for it in Settings on the installed `1.0.1` app.

Windows may still warn that the installer is unsigned. Code signing requires a trusted certificate; the updater does not bypass Windows SmartScreen.

## What to send back for connection help

After creating and publishing the first release, send:

1. The repository URL: `https://github.com/Aidenthebest6789/personal-ai-desktop-starter`
2. The release URL for `v1.0.1`
3. The exact error text if a VS Code task, release upload, or in-app update check fails

Do **not** send your Groq API key, GitHub password/token, or code-signing certificate/password.
