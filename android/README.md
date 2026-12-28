# Log Notes for Android

A small app that opens the live site in a WebView, so site changes reach testers without a new APK. A new APK is only needed when something in this folder changes.

- `src/`, `res/`, `assets/bridge.js`: the app. bridge.js adds what a WebView lacks: downloads, copying, the share sheet, and the bar color.
- `build.sh`: builds and signs it with Ubuntu's Android tools. Its top lines say what it needs.
- `check.mjs` tries the app in an emulator. **Check Android app** in the Actions tab runs it, with a throwaway key.
- Raise `versionCode` in `AndroidManifest.xml` for each new APK, and sign with the same key as before. With another key, testers must uninstall first.
- The signing key and its password must never go in this repo. The key is in the project files.
- `tools/draw-icon.js`: draws the two icon layers from the site's icon.
- Works on Android 10 and newer.
