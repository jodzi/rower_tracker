# Rower Tracker

A lightweight, ad-free, 100% client-side, landscape-first **Web Bluetooth PWA** for standard FTMS (`0x1826` / `0x2AD1`) rowing machines. Built for **Pixel 7 Pro (Android Chrome)** + **Pooboo Dual Scull** while watching Peloton classes on a separate screen and tracking heart rate on a Garmin watch.

**Live App:** https://jodzi.github.io/rower_tracker/

---

## Features

- **Glanceable Dual-Orientation HUD:** Landscape-first OLED dark display with a dedicated portrait layout, centered on **Stroke Rate (SPM)** and **500m Split (`M:SS`)**, with **Watts** third plus **Elapsed Time** and **Distance (m)**.
- **FTMS `0x2AD1` Multipart Merging:** Decodes inverted Bit 0 (`More Data`), merges alternating BLE 4.0 notification halves (`0x0B00` SPM/Strokes/Energy/Elapsed + `Bit 0 = 1` Distance/Pace/Power), integrates smooth pace-based distance (with positive raw delta fallback across console resets), and supports a Concept2 split-to-watts fallback when native power is absent.
- **Hands-Free Session Lifecycle:** Live telemetry updates the HUD immediately on connect, independently of the session recorder (`ready` → `recording` → `paused` → `finished`). Auto-starts on first stroke, auto-pauses after 5 seconds of rest, and resumes automatically on the next stroke.
- **Wake Lock, Fullscreen & Offline PWA:** Keeps the screen awake during workouts, provides a one-tap **Fullscreen** toggle, installs as a fullscreen Android PWA (`192×192` & `512×512` icons, following OS rotation settings), and works offline via a network-first navigation and manifest Service Worker (`sw.js`).
- **Local History, Trends & CSV Export:** Stores sessions locally in IndexedDB with a post-workout summary highlighting **Total Distance (m)** (for quick entry into Garmin Connect), inline workout note editing in History, per-workout and over-time inline SVG charts, and single-session or multi-session CSV exports.
- **Built-in Simulator & BLE Debug Inspector:** Test end-to-end on desktop without hardware via **Simulate Rower**, and inspect live raw hex packets and decoded FTMS flags with **BLE Debug**.

---

## Hardware & Browser Compatibility

- **Verified Hardware:** Pooboo Dual Scull (standard FTMS `0x1826`, Rower Data `0x2AD1`, native Instantaneous Power) + Google Pixel 7 Pro (Android Chrome).
- **Supported Browsers:** Android Chrome and desktop Chrome / Edge over HTTPS (or `localhost`).
- **iOS Note:** Safari and Chrome on iOS do not support the Web Bluetooth API (`navigator.bluetooth`). A third-party Web Bluetooth browser (such as Bluefy) is required on iOS.

---

## Privacy & Security

- **100% Local & Private:** Zero backend, zero user accounts, zero ads, zero analytics, and zero outbound network requests. All workout history stays in your browser's local IndexedDB.
- **Zero Runtime Dependencies:** Built with strict TypeScript, vanilla DOM APIs, and inline SVG (`"dependencies": {}`).
- **Hardened Client Code:**
  - Strict Content Security Policy (`default-src 'self'; connect-src 'none'; script-src 'self'; style-src 'self';`) in [index.html](./index.html).
  - ESLint-enforced ban on `.innerHTML`, `.outerHTML`, and `.insertAdjacentHTML` in `src/`.
  - CSV formula-injection escaping (`=`, `+`, `-`, `@`, `\t`, `\r` prefixed with `'`) in [src/storage/csv.ts](./src/storage/csv.ts).

---

## Local Development

```bash
npm install         # Install dev/build tooling
npm run dev         # Start Vite dev server (http://localhost:5173/rower_tracker/)
npm run typecheck   # Run TypeScript strict typecheck
npm run lint        # Run ESLint (including no-innerHTML rules)
npm test            # Run Vitest unit tests
npm run build       # Typecheck and build production bundle to dist/
npm run preview     # Preview production build locally
```

To test on desktop without a rowing machine, open the dev server in Chrome DevTools landscape (`915×412`) or portrait (`412×915`) and click **Simulate Rower**.

---

## Project Structure & Docs

```text
src/
  ble/        # FTMS 0x2AD1 parser & RowerDataMerger, Web Bluetooth client, Mock Rower
  session/    # Decoupled SessionRecorder state machine, Concept2 watts & split math
  storage/    # IndexedDB SessionRepository, sanitized CSV exporter
  ui/         # Dual-orientation HUD, Summary Modal, History, Trends, inline SVG charts
tests/        # Vitest unit tests for parser, merger, metrics, recorder, mock-rower, db, csv
```

See [SPEC.md](./SPEC.md) for the complete V1 specification & V2 backlog, and [GEMINI.md](./GEMINI.md) for repository invariants and boundaries.
