# Update and Publish Commands

Run commands in the VS Code terminal from the `Personal-AI` project folder. The repository is already connected to GitHub.

## Every time you make an app change

1. Edit and save the app files in VS Code.
2. From the project folder, commit and push your changes:

   ```powershell
   Set-Location 'C:\Users\aiden\Personal-AI-Desktop-Starter\Personal-AI'
   git status --short
   git add .
   git commit -m 'Describe what changed'
   git push origin main
   ```

3. Publish a version higher than the latest release. GitHub's latest release and this project's current version are `1.0.12`, so the next release is:

   ```powershell
   npm run release -- 1.0.13
   ```

The downloaded installer is always named `Personal-AI-App-Setup.exe`; the version remains in the app metadata and GitHub release so the updater can detect updates. From v1.0.12 onward, the in-app **Download** and **Restart to update** flow silently updates the existing installation and relaunches the app. When upgrading from an earlier version, complete its installer wizard once to receive the silent updater.

For each later release, use a version higher than both the latest GitHub release and the version in `package.json` (`1.0.12`, `1.1.0`, etc.). Enter only `major.minor.patch` numbers—no `v` prefix or trailing slash. The release script tests, builds, tags, pushes, and uploads all update files. It requires a clean working tree, so commit and push code changes first.

## Update the installed app

Once a newer release is published, open **Settings → About Personal AI → Check for updates**. Review **What's new?**, choose **Download**, then **Restart to update**. A version already at the latest release will report that it is up to date. Keep the GitHub repository public so installed copies can check updates without a token.

The installed app checks for updates on launch as well. If your installed copy does not offer the available update, install the current `1.0.12` release once; use in-app updates for later versions.

If an installed copy cannot open, close its error dialog and repair it from the terminal using the latest published installer:

```powershell
$tag = gh release view --repo Aidenthebest6789/personal-ai-desktop-starter --json tagName --jq .tagName
gh release download $tag --repo Aidenthebest6789/personal-ai-desktop-starter --pattern 'Personal-AI-App-Setup.exe' --dir $env:TEMP
if ($LASTEXITCODE -ne 0) { throw 'Could not download the latest installer.' }
Start-Process (Join-Path $env:TEMP 'Personal-AI-App-Setup.exe')
```

Never put a Groq API key, GitHub token, or signing certificate/password in source files or commits.
