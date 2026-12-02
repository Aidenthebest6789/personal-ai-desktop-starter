# Publish an App Update (PowerShell)

Use the VS Code terminal. These commands assume the public GitHub repository is already connected and authenticated.

## Every time you change the app

1. Change and save your code in VS Code.
2. In the VS Code terminal, run:

   ```powershell
   Set-Location 'C:\Users\aiden\Personal-AI-Desktop-Starter\Personal-AI'
   git status --short
   ```

3. If the listed changes are yours, commit and push them:

   ```powershell
   git add .
   git commit -m 'Describe what changed'
   git push origin main
   ```

4. Publish the next version. The current published release is `1.0.3`, so the next version must be higher. Example:

   ```powershell
   npm run release -- 1.0.4
   ```

The release command runs tests, builds the Windows installer and update metadata, then publishes them to the public GitHub Releases page. Wait for `Published v1.0.4` before closing the terminal. Use a new, higher version for every future release (`1.0.5`, `1.1.0`, etc.). Enter only the version numbers—no `v` prefix and no trailing slash.

If Git says there is nothing to commit, there are no uncommitted code changes; skip the `git add`, `git commit`, and `git push` commands and run the release command if you still need to publish a new version. If any command fails, stop and fix that error before continuing.

## Install updates

The installed app checks GitHub Releases on startup. To check manually, open **Settings → Check for updates**. When an update is offered, select **Download**, then **Restart to update**. The update only appears after the release command has successfully published a newer version.

For example, after publishing `1.0.4`, an installed `1.0.3` app can find it. Older installs without the updater need a newer installer once before in-app updates are available.

## Keep credentials private

The repository must remain public for anonymous update checks. Never put a Groq API key, GitHub token, or signing certificate/password in source files or commits.
