# Airspace ATC — Android APK build

This repository is configured to build the Tauri 2 application as an Android APK using GitHub Actions. The workflow runs in GitHub's cloud; no local Android Studio or laptop is required.

## Build from GitHub

1. Upload the complete contents of this project to the root of your GitHub repository (keep the `.github/workflows/android-apk.yml` file).
2. Open the repository's **Actions** tab.
3. Select **Build Airspace ATC Android APK**.
4. Tap **Run workflow** and confirm.
5. Wait for the run to finish successfully.
6. Open that run and download the `airspace-atc-android-apk` artifact. GitHub downloads it as a ZIP; extract it on your Android phone and tap the APK to install.

The workflow builds the `aarch64` Android target, which is suitable for most modern Android phones. The artifact is a test/install APK, not a Play Store release.

## App details

- Default radar radius: 30 km.
- Public OpenSky data polling: 15 seconds, with backoff after errors.
- Radar animation and local interpolation run independently of network polling.
- The UI has a dedicated narrow-screen layout.
- Location access depends on Android WebView permission behavior; the Bengaluru reference location remains as a fallback.

This is an enthusiast visualization, not an operational ATC system or a flight-safety tool. Public aircraft data can be delayed, incomplete, or rate-limited.
