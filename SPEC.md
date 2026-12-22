# Spec: Rower Tracker PWA — V1

## Objective

Build a personal, ad-free, 100% client-side, landscape-first Web Bluetooth Progressive Web App (PWA) for a **Pixel 7 Pro (Android Chrome)** that connects to a **Pooboo Dual Scull** rowing machine over standard Bluetooth FTMS (`0x1826`, Rower Data characteristic `0x2AD1`).

### Problem & Context
- The user watches Peloton rowing classes on a separate screen and records heart rate on a Garmin watch.
- Kinomap's "free workout" mode has annoying ads, pop-ups, and bloated features while offering limited tracking/history.
- After finishing a row, the user manually enters total workout distance into Garmin Connect.

### Primary & Secondary Goals
1. **Primary — Glanceable Live Dual-Orientation HUD:** High-contrast, landscape-first live display (with a dedicated portrait layout) showing big **Stroke Rate (SPM)** and **500m Split (`M:SS`)**, **Watts (`W`)** as a prominent third metric (for relative workout-to-workout comparison; native FTMS power with Concept2 formula fallback), plus **Elapsed Time** and **Total Distance (m)**.
2. **Secondary — Local History, Trends & Export:** Automatic local storage in IndexedDB, a post-workout summary highlighting **Total Distance (m)** for easy Garmin Connect entry, a **History & Trends** view (session list, per-workout chart, and over-time trends), and sanitized **CSV export**.

---

## Functional Requirements

### 1. Web Bluetooth & FTMS `0x2AD1` Parsing
- **Device Discovery:**
  - Primary connect flow uses `navigator.bluetooth.requestDevice({ filters: [{ services: [0x1826] }] })`.
  - Secondary fallback button ("Show all Bluetooth devices") uses `acceptAllDevices: true, optionalServices: [0x1826]` in case the Pooboo Dual Scull does not advertise `0x1826` in its BLE advertising packet.
  - Subscribe to GATT Service `0x1826` (Fitness Machine) → Characteristic `0x2AD1` (Rower Data) notifications.
- **FTMS `0x2AD1` Binary Parsing (Little-Endian `DataView`):**
  - Read `flags` as `uint16` at byte offset `0`.
  - **CRITICAL — Inverted Bit 0 (`0x0001`, More Data):** Per the Bluetooth FTMS specification, when Bit 0 === `0`, `Stroke Rate` (`uint8`, `0.5` SPM resolution → divide by `2`) and `Stroke Count` (`uint16`) **ARE** present. When Bit 0 === `1`, they are **omitted**.
  - Parse subsequent optional fields strictly in spec order based on flag bits:
    - Bit 1 (`0x0002`): Average Stroke Rate (`uint8`, `0.5` SPM resolution)
    - Bit 2 (`0x0004`): Total Distance (`uint24` — 3 unsigned bytes little-endian, meters)
    - Bit 3 (`0x0008`): Instantaneous Pace (`uint16`, seconds per 500m)
    - Bit 4 (`0x0010`): Average Pace (`uint16`, seconds per 500m)
    - Bit 5 (`0x0020`): Instantaneous Power (`sint16`, Watts)
    - Bit 6 (`0x0040`): Average Power (`sint16`, Watts)
    - Bit 7 (`0x0080`): Resistance Level (`sint16`, unitless)
    - Bit 8 (`0x0100`): Expended Energy (`uint16` Total + `uint16` Energy/Hour + `uint8` Energy/Min = 5 bytes)
    - Bit 9 (`0x0200`): Heart Rate (`uint8`, bpm — parsed to advance byte offset accurately, ignored in UI)
    - Bit 10 (`0x0400`): Metabolic Equivalent (`uint8`, 0.1 MET)
    - Bit 11 (`0x0800`): Elapsed Time (`uint16`, seconds)
    - Bit 12 (`0x1000`): Remaining Time (`uint16`, seconds)
  - Guard all reads against truncated payloads (`DataView.byteLength` bounds check) and return explicit parse errors rather than throwing uncaught exceptions.
- **Multipart Notification Merging (`RowerDataMerger`):**
  - The Pooboo Dual Scull alternates multipart `0x2AD1` notifications (e.g., `0x0B00` with Stroke Rate, Stroke Count, Energy, HR, and Elapsed Time vs. `Bit 0 = 1` packets with Distance, Instantaneous Pace, and/or Power). `RowerDataMerger` merges incoming packets by preserving omitted (`undefined`) fields across alternating frames while immediately applying explicit `0` values and expiring stale instantaneous metrics (`strokeRateSpm`, `instantaneousPaceSec`, `instantaneousPowerWatts`) after 3 seconds without updates.
- **Watts Calculation & Fallback:**
  - Use FTMS `instantaneousPower` (Bit 5) when present and `> 0`, tagging the reading as `native`.
  - If Bit 5 is absent or `0` while `instantaneousPace` is valid (`60 <= paceSeconds <= 600`), compute derived watts via the Concept2-standard power curve:
    `Math.round(2.80 / Math.pow(paceSeconds / 500, 3))`
    and tag the reading as `derived` (indicated subtly in the UI, e.g., `~W` or `est`).
- **Pace-Integrated Distance (with Raw Delta Fallback):**
  - The Pooboo Dual Scull's raw `totalDistance` counter ticks in coarse 10m jumps and under-reports ~35% relative to its own `instantaneousPace`. By default (`distanceMode: 'pace'`), `SessionRecorder` integrates distance smoothly from `(500 / instantaneousPaceSec) * dtSec` (clamped `dtSec <= 5s`, paused gaps excluded), matching Kinomap and keeping live split, session average split, and Garmin Connect consistent. When valid pace (`60–600s`) is unavailable (or `distanceMode: 'raw'`), it falls back to positive deltas of `totalDistance` so mid-session console resets do not corrupt totals.
- **BLE Debug Inspector:**
  - Collapsible drawer/panel accessible from the navigation/status bar displaying the latest raw hex packet, decoded flag bits, and parsed fields so any Pooboo firmware quirks can be diagnosed directly on the Pixel 7 Pro.

### 2. Live Dual-Orientation HUD (Landscape-First)
- **Orientation & Layout:**
  - Dual orientation (`orientation` omitted in `manifest.webmanifest` to follow OS/user rotation settings) with a dark high-contrast OLED athletic-instrument palette (`#000000` canvas, `#0b0e14` surfaces, semantic top accent bars: amber SPM, cyan 500m Split, emerald Watts, crisp tabular numerals `font-variant-numeric: tabular-nums`).
  - **Landscape Layout:** 3-column hero row (`SPM`, `500m Split`, `Watts`), 3-column secondary row (`Elapsed Time`, `Distance (m)`, action controls), and a **bottom navigation/status bar** clearing the rower's phone-holder lip.
  - **Portrait Layout:** Top navigation/status bar, full-width `500m Split` hero, 2-column `SPM` + `Watts`, 2-column `Elapsed Time` + `Distance (m)`, and full-width thumb-friendly action controls at the bottom.
  - Touch targets for interactive buttons at least `48×48px` for sweaty-finger usability.
- **Screen Wake Lock:**
  - Acquire `navigator.wakeLock.request('screen')` whenever connected or actively recording; automatically re-acquire on `document.visibilitychange` when returning to foreground.
- **Graceful BLE Disconnect & Auto-Reconnect:**
  - If BLE drops mid-workout, transition recorder to `paused`, keep the active session in memory, show a clear non-blocking reconnect banner with a one-tap **Reconnect** button, and attempt automatic `gatt.connect()` backoff retries where supported by Chrome.

### 3. Session Lifecycle (Decoupled from Telemetry)
- **Architectural Decoupling:**
  - Live BLE telemetry (`BleReading` stream) updates the HUD immediately upon connection regardless of recorder state.
  - Session recording runs as an independent state machine (`disconnected` → `ready` → `recording` → `paused` → `finished`).
  - Switching between auto-start and manual Start/Stop in a future version must require only changing the trigger condition (~10 lines), with zero changes to BLE parsing, HUD rendering, or storage.
- **V1 Default Behavior (Hands-Free):**
  - `ready`: Connected and displaying live metrics; waiting for the first active stroke (`strokeRate > 0` or stroke count increment).
  - `recording`: Auto-starts on the first stroke; accumulates active elapsed duration, distance deltas, stroke count deltas, and downsampled 1 Hz samples (`{ t, spm, splitSec, watts, distanceM }`).
  - `paused`: Auto-pauses after **5 seconds** of inactivity (`spm === 0` and no stroke count change); automatically resumes (`recording`) on the next stroke. Also supports a manual **Pause/Resume** button.
  - `finished`: Triggered by tapping **Finish & Save** (or **Discard** with confirmation prompt).

### 4. Post-Workout Summary, History & Trends, and CSV Export
- **Post-Workout Summary:**
  - Displays **Total Distance (m)** as the hero number (optimized for quick entry into Garmin Connect), along with Duration, Avg 500m Split, Avg Watts, Avg SPM, Total Strokes, and an optional plain-text workout note.
- **Local Persistence (IndexedDB):**
  - Store completed sessions locally in IndexedDB (`rower-tracker-db`), including summary stats and the 1 Hz sample array. Zero backend or external sync.
- **History & Trends Views:**
  - **History:** Reverse-chronological list of saved workouts (date/time, distance, duration, avg split, avg watts). Tapping a row opens a detail view with inline workout note editing, per-workout inline SVG charts (500m Split, Watts, SPM over time with avg and Best/Max labels), Delete (with confirmation), and Export CSV.
  - **Trends:** Lightweight inline SVG trend charts showing **Avg 500m Split**, **Avg Watts**, and **Total Distance** across saved sessions over time.
- **CSV Export:**
  - Export either a single session's 1 Hz time-series CSV or an all-sessions summary CSV.
  - Sanitize all string fields against CSV formula injection by prefixing cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with a single quote (`'`), and properly quote fields containing commas, quotes, or newlines.

### 5. Mock Rower Simulator (Dev & Desktop Testing)
- Built-in **Simulate Rower** toggle/button (available without Web Bluetooth hardware) that generates realistic FTMS `0x2AD1` binary `DataView` frames (including warm-up, steady-state, intervals, and pauses) and feeds them through the exact same `parseRowerData()` and session recorder pipeline.

---

## Tech Stack & Hosting

- **Build & Language:** Vite + TypeScript (`strict: true`), vanilla DOM + CSS + inline SVG (zero heavy frontend frameworks, minimal npm dependencies to minimize supply-chain surface).
- **PWA:** `manifest.webmanifest` (`display: "fullscreen"`, `display_override: ["fullscreen", "standalone"]`, `orientation` omitted to follow OS/user rotation settings) + Service Worker (`sw.js`) using network-first caching for navigation/HTML and the manifest, and cache-first for static assets.
- **Storage:** Native browser IndexedDB (via tiny typed wrapper; no heavy ORM).
- **Testing:** Vitest in Node environment (with `fake-indexeddb` for IndexedDB repository tests).
- **Hosting:** Static HTTPS deployment via **GitHub Pages** (`https://<user>.github.io/rower_tracker/`, Vite `base: '/rower_tracker/'`, automated GitHub Actions deployment, strict CSP enforced via `<meta>` tag).

### Security Posture
- **Zero network attack surface:** No backend, no user accounts, no third-party CDNs, no analytics, no ads, no external API calls.
- **Strict Content Security Policy (CSP):**
  `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'self'; form-action 'none';`
  (Enforced via `<meta http-equiv="Content-Security-Policy">` in `index.html`.)
- **XSS Prevention:** Never use `innerHTML`, `outerHTML`, or `insertAdjacentHTML` with dynamic data; construct DOM nodes via `document.createElement` and `textContent`.
- **CSV Safety:** Formula-injection escaping on all exported CSV cells.
- **BLE Scoping:** Request only FTMS (`0x1826`) / Rower Data (`0x2AD1`) unless user explicitly invokes the manual fallback picker.

---

## Commands

```bash
# Start local development server (use localhost or HTTPS tunnel for Web Bluetooth)
npm run dev

# Typecheck TypeScript in strict mode
npm run typecheck

# Lint source files
npm run lint

# Run unit tests
npm test

# Build production static PWA bundle
npm run build

# Preview production build locally
npm run preview
```

---

## Project Structure

```text
index.html                  # App shell, strict CSP <meta>, manifest link
public/
  manifest.webmanifest      # PWA metadata (fullscreen, OS-controlled orientation)
  sw.js                     # Offline Service Worker (network-first HTML/manifest)
  icons/                    # App icons (192x192, 512x512)
src/
  main.ts                   # Entry point, navigation, Wake Lock, SW registration
  styles/                   # Dual-orientation HUD, dark theme, responsive layout CSS
  ble/
    ftms-parser.ts          # Pure FTMS 0x2AD1 DataView decoder + hex formatter
    ble-client.ts           # Web Bluetooth GATT 0x1826/0x2AD1 client & reconnect
    mock-rower.ts           # Simulated FTMS 0x2AD1 DataView frame generator
  session/
    recorder.ts             # Decoupled workout state machine (auto-start/auto-pause)
    metrics.ts              # Concept2 watts formula, split formatting, averages
  storage/
    db.ts                   # Typed IndexedDB repository for workout sessions
    csv.ts                  # Sanitized CSV serializer & browser download helper
  ui/
    hud-view.ts             # Live dual-orientation HUD + BLE Debug Inspector
    summary-modal.ts        # Post-workout summary (hero Total Distance for Garmin)
    history-view.ts         # Session list + per-workout detail & SVG chart
    trends-view.ts          # Over-time inline SVG trend charts
    svg-chart.ts            # Lightweight, dependency-free inline SVG chart builder
tests/
  ftms-parser.test.ts       # Unit tests for 0x2AD1 flags, Bit 0 inversion, bounds
  recorder.test.ts          # Unit tests for auto-start, auto-pause, distance deltas
  metrics.test.ts           # Unit tests for watts fallback and split formatting
  csv.test.ts               # Unit tests for CSV serialization & formula escaping
  db.test.ts                # Unit tests for IndexedDB session serialization/queries
  mock-rower.test.ts        # Unit tests for simulated FTMS 0x2AD1 frame generation
  smoke.test.ts             # Basic toolchain smoke test
SPEC.md                     # This specification (source of truth)
GEMINI.md                   # Agent & repository instructions
```

---

## Code Style

- Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, explicit return types on exported functions).
- Keep BLE parsing, metrics math, session state machine, and CSV serialization as **pure, DOM-free functions/classes** so they can be unit-tested deterministically.
- Construct DOM safely with `document.createElement` and `textContent`; never interpolate untrusted or dynamic strings into `innerHTML`.

```ts
// Example: pure FTMS parsing + safe DOM rendering pattern
export function computeDerivedWatts(paceSecondsPer500m: number): number | null {
  if (!Number.isFinite(paceSecondsPer500m) || paceSecondsPer500m < 60 || paceSecondsPer500m > 600) {
    return null;
  }
  return Math.round(2.8 / Math.pow(paceSecondsPer500m / 500, 3));
}

export function setMetricText(el: HTMLElement, value: string): void {
  el.textContent = value;
}
```

---

## Testing Strategy

- **Unit Tests (Vitest):**
  - `ftms-parser.test.ts`: Verify inverted Bit 0 (`0` = stroke rate/count present, `1` = omitted), `0.5` SPM scaling, 3-byte `uint24` distance decoding, `sint16` power, all optional bit combinations up to Bit 12, and truncated buffer handling.
  - `metrics.test.ts`: Verify Concept2 watts fallback (`2.80 / (split/500)^3`), out-of-range split guards, and `M:SS` split formatting.
  - `recorder.test.ts`: Verify `ready → recording` on first stroke, 5s inactivity `recording → paused`, resume on next stroke, pace-integrated distance (`distanceMode: 'pace'`), distance-reset delta protection, and 1 Hz downsampling.
  - `mock-rower.test.ts`: Verify simulated binary FTMS `0x2AD1` frame generation through `parseRowerData()`.
  - `csv.test.ts`: Verify single-session and multi-session CSV formatting plus formula-injection escaping (`=`, `+`, `-`, `@`, `\t`, `\r`).
  - `db.test.ts`: Verify IndexedDB CRUD (using `fake-indexeddb` in tests if needed) and reverse-chronological sorting.
- **Manual / Hardware Verification:**
  - Desktop browser verification using the built-in **Mock Rower Simulator** in landscape (`915×412`) and portrait (`412×915`) viewports (Pixel 7 Pro logical sizes).
  - Live hardware smoke test on Pixel 7 Pro Chrome with the Pooboo Dual Scull (`chrome://bluetooth-internals` + built-in BLE Debug Inspector).

---

## Boundaries

- **Always:**
  - Run `npm run typecheck`, `npm test`, and `npm run build` before considering work complete.
  - Keep `SPEC.md` updated if data models, FTMS assumptions, or scope change.
  - Validate binary `DataView` lengths before reading bytes.
  - Escape CSV cells and avoid `innerHTML` with dynamic content.
- **Ask First:**
  - Adding any new runtime npm dependency.
  - Changing the IndexedDB schema version or migrating stored workout structure.
  - Adding external network calls or relaxing the strict CSP.
  - Changing GitHub Actions / deployment workflow targets.
- **Never:**
  - Commit secrets, API keys, or personal workout data dumps.
  - Add ads, tracking scripts, analytics, or third-party CDNs.
  - Remove or weaken failing unit tests to force green builds.
  - Couple BLE telemetry rendering directly to the workout recording state (must remain cleanly separated).

---

## Success Criteria

1. Connects to the Pooboo Dual Scull on Pixel 7 Pro Chrome via Web Bluetooth (`0x1826` / `0x2AD1`) or via the "Show all Bluetooth devices" fallback, and renders live **SPM**, **500m Split**, **Watts**, **Elapsed Time**, and **Distance (m)** in a dark dual-orientation HUD.
2. Screen Wake Lock keeps the Pixel 7 Pro screen awake throughout the workout without timing out.
3. Hands-free session lifecycle auto-starts on first stroke, auto-pauses within ~5s of stopping, resumes cleanly on next stroke, and preserves elapsed distance across brief BLE disconnects or rower counter resets.
4. Finishing a workout shows a clear **Total Distance (m)** summary, saves the session locally in IndexedDB, and persists offline across reloads/PWA launches.
5. **History & Trends** displays saved sessions, per-workout SVG charts, and over-time SVG trends for avg split, avg watts, and total distance; **CSV Export** produces valid, formula-escaped CSV files.
6. Built-in **Mock Rower Simulator** allows full end-to-end desktop testing without physical rower hardware.
7. `npm run typecheck`, `npm test`, and `npm run build` pass with zero errors, and the production bundle violates zero strict CSP rules (`connect-src 'none'`).

---

## Out of Scope (Deferred to V2+)

- **Peloton Pace Target Zone Engine:** Color-coded Easy / Moderate / Challenging / Max calibration zones (deferred until needed).
- **BLE Heart Rate Monitor Integration:** Heart rate is tracked separately on the user's Garmin watch.
- **Direct Garmin Connect / Strava Sync & FIT/TCX Export:** User manually enters total distance into Garmin Connect.
- **Manual Start/Stop Toggle UI:** V1 defaults to hands-free auto-start/auto-pause; architecture keeps telemetry and recording decoupled so adding a manual toggle later is trivial.
- **Cloud Accounts / Cross-Device Sync / Backend:** Intentionally excluded to keep privacy, simplicity, and security maximal.
- **Bulk History Cleanup ("Clear All" / Multi-Select Delete):** V1 supports single-session deletion (2-tap **Delete → Confirm Delete?** in History); V2 can add bulk clearing if needed later.

---

## Open Questions

None remaining for V1. Pooboo Dual Scull hardware behavior verified end-to-end on Pixel 7 Pro Chrome & installed fullscreen PWA:
- Advertises `0x1826` directly (`Connect Rower` discovers it without needing the fallback picker).
- Emits alternating multipart `0x2AD1` packets (merged cleanly by `RowerDataMerger`).
- Populates native Instantaneous Power (`NativeW`, Bit 5).
