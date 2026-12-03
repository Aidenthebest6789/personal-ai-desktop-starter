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

On first launch, open **Settings → AI Assistance**, paste your Groq API key, and select **Save settings**. Settings and chat history are stored under Electron's per-user application data folder. The key is encrypted using Electron's `safeStorage` on Windows and is never returned to the app window. Leave the key field blank when changing the model to keep the saved key. The Save button appears when settings have unsaved changes.

Default model:
`openai/gpt-oss-120b`

You can change the model ID in Settings.

## Build a Windows installer

Run this from the `Personal-AI` project folder:

```powershell
npm run build
```

The installer will be created in `dist` as `Personal-AI-Setup-<version>.exe` and installs for the current Windows user without requiring administrator elevation.
Before installing, the setup wizard displays the Privacy Policy and Terms of Service. The page starts with **I disagree** selected and requires scrolling to the end and accepting before setup can continue. This gate appears in the installer; it cannot prevent someone from downloading the installer itself from GitHub Releases.

Unsigned installers can still trigger Microsoft Defender SmartScreen warnings. This app cannot bypass those protections: to reduce warnings for downloads, build and distribute it with a trusted code-signing certificate. Configure electron-builder's `CSC_LINK` and `CSC_KEY_PASSWORD` environment variables in a secure release environment; never put the certificate or password in source control. SmartScreen reputation can still take time to establish, and signing does not guarantee that every antivirus product will allow a file.

## Check for and publish updates

The installed app checks GitHub Releases on launch. In **Settings → About Personal AI**, you can see installed/latest versions, manually check, preview release notes with **What's new?**, and download an update with progress shown. Installation updates the existing install when you confirm **Restart to update**; the app reports success or failure when it next opens. Releases use the public repository `Aidenthebest6789/personal-ai-desktop-starter`; no custom backend is needed.

To publish future versions from VS Code:

1. Open the `Personal-AI` folder in VS Code and make/commit/push your source changes.
2. Follow the copy-paste release commands in [Instructions/README.md](./Instructions/README.md). The release script tests, builds the installer, and publishes the update metadata and installer to GitHub Releases.

Keep the GitHub repository public so installed copies can check and download releases without an embedded token.

## Current scope
This version includes:
- Electron desktop window with context isolation and sandboxing
- Groq chat completions from the Electron main process
- Encrypted local API-key storage (when Windows secure storage is available)
- Local chat history
- Right-click conversation management to rename or delete saved chats
- Tabbed settings with change detection and explicit saving
- GitHub Releases update checks, release notes, download progress, and update outcome notifications

The sidebar entries for Search, Files and MCP are placeholders in this foundation build. Your Claude Code MCP servers do **not** automatically become available inside this app. The next development phase is to add an MCP client manager and explicitly configure DuckDuckGo, Playwright and Filesystem for this app.

## Security notes
- Do not expose your API key in screenshots or source files.
- Filesystem and browser automation tools can perform powerful actions. Add explicit permissions and confirmations before enabling them.
- Settings and chat history are stored locally on this PC. Chat messages and your API key are sent to Groq when you request AI responses; the first message is also sent to generate a conversation title. Review Groq's privacy policy and avoid including sensitive information in prompts. Public GitHub releases expose the app source and installer, not your local data.
