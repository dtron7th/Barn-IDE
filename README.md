# Barn IDE

Barn IDE for Android tablets: an open source code editor (VS Code-style) with live preview, GitHub sync and an AI agent, made by Sozin - X.
Download: https://sozin-x.com/barn-ide.html

## How it is made
- `www/` is the app itself (the same Barn IDE as https://sozin-x.com/barn-ide/, with the editor engine bundled so it works offline).
- `ext-src/` is the extension host: it runs the code of VS Code extensions. `npm run vendor` builds it into `www/vendor/ext/`.
- `android/` is the Android shell (Capacitor). App id: `com.sozinx.barnide`.
  `BarnFilesPlugin.java` adds the Save dialogs and Import Folder.
- Every push is built by GitHub Actions (`.github/workflows/barn-ide-apk.yml`; the copy in `github-workflow/` is there because the file has to be moved into `.github/workflows/` by hand once):
  - **BarnIDE-apk**: an APK to install straight away for testing.
  - **BarnIDE-play**: the .aab for Google Play. With the `PLAY_SERVICE_ACCOUNT_JSON` secret it is sent to Google Play by itself.
  - A **GitHub release** "Barn IDE 1.2.N" with the APK (when the keystore secrets are set).

## Start window
Barn IDE opens with a small window over the home screen, like Xuan CAD's (`www/js/splash.js`, `StartWindowPlugin.java`). It checks for updates and has the Pro key field, which is switched off until Pro is ready. The picture is `www/splash.jpg`.

## Updates
Every start, Barn IDE checks for a new version and shows the update window (Later / Update now), like the Snippet Tool:
- Installed from **Google Play**: Google Play downloads and installs the new version inside the app.
- Installed any other way (an APK from GitHub): it reads this repo's latest release and downloads its APK.
- Help › Check for Updates checks by hand. Settings › Update › Mode turns the start-up check off.

To publish an update: change files in `www/`, then commit and push with GitHub Desktop. The commit message becomes the "What's new" text.

## Extensions
Any extension on Open VSX can be installed. Each one's code runs in its own worker inside a sandboxed frame, so it can use
the open project and the internet but not Barn IDE's page or saved keys (`www/js/ext-runtime.js` is the other end).
- Node.js features are imitated in `ext-src/node.js`. JavaScript helper programs (language servers) work; other programs, native modules, debuggers and network ports don't exist on a tablet.
- Live Server and similar extensions use Barn IDE's own web server (`LiveServer.java`, `www/js/live-server.js`): Go Live opens the page in Chrome at `http://127.0.0.1:5500` and reloads it after a save. Only this device can reach it. It stays on while you use other apps (`LiveService.java`, a foreground service with a Stop button in its notification). The web version opens Live Preview instead. Setting: `livePreview.goLive`.
- Problems: Extensions > the gear next to one > Show Output.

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
