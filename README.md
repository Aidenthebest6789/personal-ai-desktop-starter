# Personal AI Desktop

A private Windows desktop AI chat starter built with Electron and Node.js.

## Requirements
- Node.js LTS (includes npm)
- Windows 10/11
- A Groq API key

## Run in development
In PowerShell, enter the project folder (the folder containing `package.json`) and install dependencies:

```powershell
Set-Location .\Personal-AI
npm install
npm start
```

If you opened this README from inside `Personal-AI`, run only `npm install` and `npm start`.

On first launch, open **Settings**, paste your Groq API key, and save. Settings and chat history are stored under Electron's per-user application data folder. The key is encrypted using Electron's `safeStorage` on Windows and is not sent to the renderer process. Leave the key field blank when changing the model to keep the saved key.

Default model:
`openai/gpt-oss-120b`

You can change the model ID in Settings.

## Build a Windows installer

Run this from the `Personal-AI` project folder:

```powershell
npm run build
```

The installer will be created in `dist` as `Personal-AI-Setup-<version>.exe` and installs for the current Windows user without requiring administrator elevation.

Unsigned installers can still trigger Microsoft Defender SmartScreen warnings. This app cannot bypass those protections: to reduce warnings for downloads, build and distribute it with a trusted code-signing certificate. Configure electron-builder's `CSC_LINK` and `CSC_KEY_PASSWORD` environment variables in a secure release environment; never put the certificate or password in source control. SmartScreen reputation can still take time to establish, and signing does not guarantee that every antivirus product will allow a file.

## Check for and publish updates

The installed app checks GitHub Releases on launch and includes **Check for updates** in Settings. Updates are downloaded only after selecting the offered download button; installation waits for confirmation to restart. Releases use the public repository `Aidenthebest6789/personal-ai-desktop-starter`; no custom backend is needed.

To create the public repository and publish future versions from VS Code:

1. Install Git for Windows and the GitHub CLI (`gh`), then authenticate in the VS Code terminal with `gh auth login`.
2. Open this `Personal-AI` folder in VS Code. Initialize Git and create the initial commit in Source Control, then use **Terminal > Run Task > Personal AI: Create public GitHub repository**.
3. Use **Terminal > Run Task > Personal AI: Publish update**. Enter `1.0.1` for the first release. For future releases, enter a newer version such as `1.0.2`. The task tests, builds the installer, pushes a version tag and creates a GitHub Release with the update metadata and installer.

The app's update check will report an error until the public repository exists and has its first release. Keep the GitHub repository public so installed copies can check and download releases without an embedded token.

## Current scope
This version includes:
- Electron desktop window with context isolation and sandboxing
- Groq chat completions from the Electron main process
- Encrypted local API-key storage (when Windows secure storage is available)
- Local chat history
- Model setting and GitHub Releases update checks

The sidebar entries for Search, Files and MCP are placeholders in this foundation build. Your Claude Code MCP servers do **not** automatically become available inside this app. The next development phase is to add an MCP client manager and explicitly configure DuckDuckGo, Playwright and Filesystem for this app.

## Security notes
- Do not expose your API key in screenshots or source files.
- Filesystem and browser automation tools can perform powerful actions. Add explicit permissions and confirmations before enabling them.
- Your API key, settings and chat history stay on this PC; public GitHub releases expose the app source and installer, not your personal data.
