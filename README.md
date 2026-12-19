# AIRSPACE ATC — Android and Linux

For the phone APK build using GitHub Actions, follow [ANDROID-BUILD.md](ANDROID-BUILD.md).

# AIRSPACE ATC — Linux Desktop Workstation

A native Linux desktop application with a professional, ATC-inspired circular radar scope. The default surveillance radius is **30 km**, centred on browser/webview location permission or a Bengaluru fallback.

## Included

- Circular radar scope with 10 / 20 / 30 km range rings, compass bearings and a rotating sweep.
- Aircraft plotted by bearing and distance, with heading-oriented symbols and clickable flight telemetry.
- Smooth local position interpolation between feed snapshots, plus short aircraft history trails.
- Configurable labels, airport markers, trails and optional audio alerts.
- Full-screen mode, UTC/local clocks, aircraft count and basic traffic statistics.
- Native desktop data access: the Tauri Rust backend calls OpenSky directly; no separate Python server is needed.
- Responsible polling: starts at 15 seconds and backs off progressively after errors (up to 120 seconds). The radar animation itself redraws continuously, so aircraft move smoothly between data snapshots.

## Data source and limitations

The app uses the public OpenSky Network `/api/states/all` endpoint. Public availability, coverage and rate limits can vary. A blank scope does not prove that no aircraft are nearby. The public feed does not guarantee a new position every two seconds, so the app interpolates positions locally rather than hammering the service. The two airport entries are Bengaluru examples; the airport list is not yet dynamically discovered for arbitrary locations.

This is an enthusiast visualization, **not a certified ATC system** and must not be used for flight operations or safety decisions.

## Linux prerequisites (Ubuntu / Debian)

Install the Tauri/WebKit build dependencies:

```bash
sudo apt update
sudo apt install -y build-essential curl wget file pkg-config libssl-dev \
  libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libwebkit2gtk-4.1-dev
```

Install **Rust stable** (if not already installed):

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"
```

Install **Node.js 20 or newer** and npm. Verify:

```bash
node --version
npm --version
rustc --version
cargo --version
```

## Run in development mode

From this project folder:

```bash
npm install
npm run tauri dev
```

The first run downloads and compiles Rust dependencies and may take a few minutes. The app opens in its own desktop window.

## Build installable Linux packages

```bash
npm run tauri build
```

When the build completes, look under:

```text
src-tauri/target/release/bundle/deb/
src-tauri/target/release/bundle/appimage/
```

The `.deb` can be installed on Debian/Ubuntu-based distributions, for example:

```bash
sudo apt install ./src-tauri/target/release/bundle/deb/*.deb
```

## Notes

- Allow location access if the WebKit permission prompt appears. If location is unavailable, the app falls back to the Bengaluru reference coordinates in `src/main.js`.
- Sound alerts are off by default. Enable **Audio alerts** in the left panel; the first user interaction unlocks audio in supported webviews.
- The application needs internet access for OpenSky data and Google Fonts. The core UI uses local CSS/JavaScript.
- For a browser-only frontend preview, the Rust Tauri command is not available; the frontend's development fallback expects the earlier local FastAPI endpoint at `http://127.0.0.1:8000`.
