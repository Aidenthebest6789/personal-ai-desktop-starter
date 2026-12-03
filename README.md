# Personal AI

Personal AI is a desktop AI chat app for Windows. It connects to Groq with your own API key and keeps your conversations, settings, and memory on your computer. -- YOUR INFORMATION WILL NEVER EVER BE LEAKED NOR FORCED TO BE LEAKED.

## Features

- **Multiple conversations.** Each chat is saved in the sidebar. After the first reply, the app asks the model for a short title. If no usable title comes back, it uses a short title taken from your first message.

- **Your own Groq key.** Add your Groq API key once in **Settings → AI Configuration**. It is stored encrypted on your computer.

- **Six selectable models.** Pick the model you want. Preview models may require access on your Groq account.

- **Response preferences.** Set a default response length and personality.

- **AI memory (off by default).** When enabled, the app may send recent conversation context to Groq to keep a short memory of useful, non-sensitive details. Memory is encrypted locally, can be reviewed and edited in **AI Configuration**, and is included in chats only while it is on. Do not put secrets or sensitive personal information in it.

- **Family-friendly mode.** Sends a trusted family-friendly instruction with every chat. This is a best-effort instruction to the model, not a guaranteed content filter, so please supervise children who use AI.

- **DuckDuckGo Search plugin.** In the sidebar's **Plugins** page, enable DuckDuckGo Search to let the assistant search the web, read public result pages, and cite its sources. No paid search key is needed. Search terms are sent to DuckDuckGo. Turning the plugin off stops it and removes its local files.

- **Languages.** English, Spanish, French, German, Portuguese, Japanese, Korean, and Chinese. The language you choose applies to the app and guides AI responses.

- **Themes.** Dark by default, with a light option.

## Install

1. [Download Personal-AI-App-Setup.exe](https://github.com/Aidenthebest6789/personal-ai-desktop-starter/releases/latest/download/Personal-AI-App-Setup.exe).

2. Run the installer. It shows the Privacy Policy and Terms of Service first. Scroll to the end and accept to continue.

3. On the final page, choose whether to launch Personal AI and whether to create desktop and Start menu shortcuts.

4. Open **Settings → AI Configuration** and paste your Groq API key.

The DuckDuckGo plugin needs Astral uv installed so that `uvx` is available. Install uv before enabling the plugin.

Windows may show a SmartScreen warning for this installer while code signing is pending. See [Code signing policy](#code-signing-policy).

## Settings

- **General.** Launch at Windows startup (off by default), language, automatic update checks (on by default), close confirmation (off by default), desktop and Start menu shortcuts, and hardware acceleration.

- **AI Configuration.** Groq API key, model, response length, personality, and AI memory.

- **Appearance.** Theme and **Relaunch after updating** (on by default).

- **About Personal AI.** Version information and **Check for updates**.

Hardware acceleration is on by default. If the interface stutters, turn it off and restart the app to use software rendering.

## Updates

Personal AI checks for updates when it starts and downloads them in the background. You can turn automatic checks off in **Settings → General**.

To check manually, open **Settings → About Personal AI** and click **Check for updates**. When an update is ready, click **Restart to update** to install it. If you are already on the latest version, the app tells you so.

If an installed copy won't open, [download the latest `Personal-AI-App-Setup.exe`](https://github.com/Aidenthebest6789/personal-ai-desktop-starter/releases/latest/download/Personal-AI-App-Setup.exe) and run it to repair the installation.

## Privacy

- Your conversations, titles, and settings are stored locally on your computer.

- Messages you send are sent to Groq to generate replies. The first message of a conversation is also sent in a short extra request to generate its title.

- If AI memory is on, recent conversation context may be sent to Groq to update your memory.

- If the DuckDuckGo plugin is on, search terms are sent to DuckDuckGo.

- Your Groq API key is stored encrypted and is never shown in the app after you save it.

The full Privacy Policy and Terms of Service are in [LEGAL.txt](LEGAL.txt) and are shown during installation.

## Code signing policy

Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org).

Personal AI is applying to the SignPath Foundation open-source program. Until approval, Windows releases are not code signed, and Windows SmartScreen may warn you when you run the installer. Once approved, Windows installers published in this repository's releases will be signed through SignPath.

- Only binaries built from the source code in this repository are submitted for signing.

- Author, reviewer, and approver: [Aidenthebest6789](https://github.com/Aidenthebest6789).

- This app does not collect or transmit data for code signing purposes. See [Privacy](#privacy) for what the app itself sends.

## Security

Never share your Groq API key, GitHub token, or any signing certificate or password. If you believe you have found a security problem, please open an issue on this repository without including any secrets.
