# Barn IDE

Barn IDE for Android tablets: an open source code editor (VS Code-style) with live preview, GitHub sync and an AI agent, made by Sozin - X.
Download: https://sozin-x.com/barn-ide.html

## How it is made
- `www/` is the app itself (the same Barn IDE as https://sozin-x.com/barn-ide/, with the editor engine bundled so it works offline).
- `android/` is the Android shell (Capacitor). App id: `com.sozinx.barnide`.
  `BarnFilesPlugin.java` adds the Save dialogs and Import Folder.
- Every push is built by GitHub Actions (`.github/workflows/barn-ide-apk.yml`; the copy in `github-workflow/` is there because the file has to be moved into `.github/workflows/` by hand once):
  - **BarnIDE-apk**: an APK to install straight away for testing.
  - **BarnIDE-play**: the .aab for Google Play. With the `PLAY_SERVICE_ACCOUNT_JSON` secret it is sent to Google Play by itself.
  - A **GitHub release** "Barn IDE 1.2.N" with the APK (when the keystore secrets are set).

## Updates
Every start, Barn IDE checks for a new version and shows the update window (Later / Update now), like the Snippet Tool:
- Installed from **Google Play**: Google Play downloads and installs the new version inside the app.
- Installed any other way (an APK from GitHub): it reads this repo's latest release and downloads its APK.
- Help › Check for Updates checks by hand. Settings › Update › Mode turns the start-up check off.

To publish an update: change files in `www/`, then commit and push with GitHub Desktop. The commit message becomes the "What's new" text.

## Barn Agent credits
People can buy credits in the app (Google Play, through RevenueCat) to use Barn Agent without their own Anthropic key.
The credits server is in `server/` — see `server/README.md` for the one-time setup, and `Deploy Credits Server.bat` to deploy it.
Until `www/js/config.js` is filled in, credits stay hidden and Barn Agent uses each person's own key.

## Secrets (Settings > Secrets and variables > Actions)
- `BARN_IDE_KEYSTORE` and `BARN_IDE_KEYSTORE_PASSWORD`: the signing key (keep the key file private, never in this repo).
  Using `barn-release.jks` (alias `barn`) means the builds install over the Barn IDE APK that's already on the tablet.
  To copy the key as base64 text in PowerShell:
  `[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\path\to\barn-release.jks")) | Set-Clipboard`
- `PLAY_SERVICE_ACCOUNT_JSON`: Google Play upload access.
- Variable `BARN_IDE_PLAY_TRACK`: `alpha` (default), `internal`, `beta` or `production`.

## Try it on a computer
Run `npm install` then `npm run vendor` once, then open `www/index.html` with Live Server.
