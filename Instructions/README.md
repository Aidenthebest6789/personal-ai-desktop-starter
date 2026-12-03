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

3. Check GitHub's latest published release and the version in `package.json`, then publish a higher version. For example, if both are `2.1.3`, use `2.1.4`:

   ```powershell
   npm run release -- 2.1.4
   ```

The downloaded installer is always named `Personal-AI-App-Setup.exe`; the version remains in the app metadata and GitHub release so the updater can detect updates. Installed copies check for updates when they launch and download available updates in the background. Use **Restart to update** under **Settings → About Personal AI** to apply one; users do not need to download and reinstall the setup file for every release. The **Relaunch after updating** option is on by default in **Settings → Configuration** and controls whether the updated app opens automatically. NSIS app ID, per-user install mode, and uninstall identity must remain stable.

The assisted installer finish page lets users choose whether to launch Personal AI and create desktop and Start menu shortcuts. The uninstaller first offers an optional reason survey. Its Discord webhook is intentionally blank in `build/installer.nsh`; with no webhook configured, answers are not sent and uninstall continues normally. A Discord webhook URL is a secret and can be extracted from a public installer, so do not put a real webhook URL into a distributed build. Use a private server-side relay if you need to collect feedback safely.

The Windows app, setup program, window, and shortcuts use `src/assets/personal-ai-app-icon.ico`. Keep the `extraResources` copy and `build/installer.nsh` shortcut icon path aligned so installed shortcuts do not fall back to a generic file icon.

Before installation, the setup wizard displays `LEGAL.txt`, which contains the Privacy Policy and Terms of Service. The page starts with **I disagree** selected and blocks continuing until the document has been scrolled to the end and accepted. This is an installer gate; GitHub Releases does not provide a download-page consent gate.

The app now keeps separate conversations in the sidebar and generates a short title after the first response. Conversation messages and titles remain in local app storage. Title generation sends the first message to Groq as an additional short request.

The **Configuration** tab is between **AI Assistance** and **About Personal AI**. It contains the **Appearance** selector (dark by default, or light), **Family-friendly mode**, **Relaunch after updating**, **Use hardware acceleration**, **Create a desktop shortcut**, and **Create a Start menu shortcut**. Changes preview immediately where applicable and are saved with **Save settings**. Shortcut defaults reflect the choices made in the installer; changing them in Configuration creates or removes the shortcuts and remembers the choices. Family-friendly mode sends a trusted, family-friendly instruction with each chat and does not accept system instructions from the renderer. This is a best-effort model instruction, not a guaranteed content filter; supervise children using AI. Hardware acceleration is on by default. Turn it off to test software rendering if the UI stutters; restart the app for the change to take effect.

For each later release, use a version higher than both the latest GitHub release and the version in `package.json` (`2.1.5`, `2.2.0`, etc.). Enter only `major.minor.patch` numbers—no `v` prefix or trailing slash. The release script tests, builds, tags, pushes, and uploads all update files. It requires a clean working tree, so commit and push code changes first.

## Update the installed app

Once a newer release is published, installed copies check on launch and download the update in the background. Open **Settings → About Personal AI** to review **What's new?** and choose **Restart to update** when the download finishes. A version already at the latest release will report that it is up to date. Keep the GitHub repository public so installed copies can check updates without a token.

The installed app checks for updates on launch as well. If your installed copy does not offer the available update, install the latest release once; use in-app updates for later versions.

## Test silent updates

Install the previous release setup manually once so the installed app has the current updater code. Then publish a higher version and launch the app. It checks for and downloads the update automatically; use **Settings → About Personal AI → Restart to update** to apply it silently. The app writes updater diagnostics, including the actual installer arguments, to `updater.log` in its `userData` directory.

To test the setup executable directly from the folder containing it:

```powershell
.\Personal-AI-App-Setup.exe /S --updated --force-run
```

If an installed copy cannot open, close its error dialog and repair it from the terminal using the latest published installer:

```powershell
$tag = gh release view --repo Aidenthebest6789/personal-ai-desktop-starter --json tagName --jq .tagName
gh release download $tag --repo Aidenthebest6789/personal-ai-desktop-starter --pattern 'Personal-AI-App-Setup.exe' --dir $env:TEMP
if ($LASTEXITCODE -ne 0) { throw 'Could not download the latest installer.' }
Start-Process (Join-Path $env:TEMP 'Personal-AI-App-Setup.exe')
```

Never put a Groq API key, GitHub token, or signing certificate/password in source files or commits.
