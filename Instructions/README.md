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

3. Publish a version higher than the latest release. The latest published version is `1.0.4`, so the next example is:

   ```powershell
   npm run release -- 1.0.5
   ```

For each later release, increase the version (`1.0.6`, `1.1.0`, etc.). Enter only `major.minor.patch` numbers—no `v` prefix or trailing slash. The release script tests, builds, tags, pushes, and uploads all update files. It requires a clean working tree, so commit and push code changes first.

## Update the installed app

Once a newer release is published, open **Settings → Check for updates**. Choose **Download**, then **Restart to update**. A version already at the latest release will report that it is up to date. Keep the GitHub repository public so installed copies can check updates without a token.

The installed app checks for updates on launch as well. If your installed copy does not offer the available update, install the current `1.0.4` release once; use in-app updates for later versions.

Never put a Groq API key, GitHub token, or signing certificate/password in source files or commits.
