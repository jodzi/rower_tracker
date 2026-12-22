# Tasks: Rower Tracker PWA — V1

Source plan: [plan.md](./plan.md) | Source spec: [SPEC.md](../SPEC.md)

---

## Phase 1: Foundation

## Task 1: Project scaffolding (Vite + TS + Vitest + ESLint + PWA shell + GH Pages workflow)

**Description:** Initialize the Vite + strict TypeScript + Vitest + ESLint toolchain, PWA shell (`index.html` with strict `<meta>` CSP, `manifest.webmanifest`, `sw.js`, vector icon), OLED dark landscape base stylesheet, safe DOM bootstrap, and GitHub Actions Pages deployment workflow.

**Acceptance criteria:**
- [x] `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` succeed with zero errors
- [x] Zero runtime dependencies in `package.json`; ESLint forbids `.innerHTML`, `.outerHTML`, and `.insertAdjacentHTML` in `src/`
- [x] `dist/` contains `index.html`, `manifest.webmanifest`, `sw.js`, and `icons/icon.svg` with `/rower_tracker/` base path

**Verification:**
- [x] Tests pass: `npm test`
- [x] Checks pass: `npm run typecheck && npm run lint`
- [x] Build succeeds: `npm run build`

**Dependencies:** None

**Files likely touched:**
- `package.json`, `tsconfig.json`, `vite.config.ts`, `eslint.config.js`, `.gitignore`
- `index.html`, `public/manifest.webmanifest`, `public/sw.js`, `public/icons/icon.svg`
- `src/main.ts`, `src/styles/main.css`, `tests/smoke.test.ts`
- `.github/workflows/deploy.yml`

**Estimated scope:** Medium (scaffolding)

---

## Task 2: FTMS `0x2AD1` binary parser + unit tests

**Description:** Implement a pure, bounds-checked little-endian `DataView` decoder for Bluetooth FTMS Rower Data (`0x2AD1`) supporting inverted Bit 0 (`More Data`), all optional flags up to Bit 12 (`uint24` distance, `sint16` power, 5-byte expended energy), and raw hex formatting for the BLE Debug Inspector.

**Acceptance criteria:**
- [x] Correctly handles Bit 0 === `0` (Stroke Rate & Stroke Count present) and Bit 0 === `1` (omitted)
- [x] Parses all optional fields through Bit 12 in spec order with `DataView.byteLength` bounds checks
- [x] Returns typed parse error (never throws uncaught exceptions) on truncated packets

**Verification:**
- [x] Tests pass: `npx vitest run tests/ftms-parser.test.ts`
- [x] Build succeeds: `npm run typecheck && npm run build`

**Dependencies:** Task 1

**Files likely touched:**
- `src/ble/ftms-parser.ts`
- `tests/ftms-parser.test.ts`

**Estimated scope:** Small (2 files)

---

## Task 3: Metrics & Concept2 watts fallback + unit tests

**Description:** Implement pure formatting and calculation helpers for 500m split (`M:SS`), duration (`MM:SS`), Concept2 watts derivation (`Math.round(2.80 / Math.pow(paceSeconds / 500, 3))` for `60 <= pace <= 600`), and native-vs-derived power resolution.

**Acceptance criteria:**
- [x] Uses native FTMS Instantaneous Power when present and `> 0`, tagged `native`
- [x] Derives watts from valid 500m split (`60–600s`) when native power is absent or `0`, tagged `derived`
- [x] Formats splits, durations, distances, and averages consistently for HUD and summaries

**Verification:**
- [x] Tests pass: `npx vitest run tests/metrics.test.ts`
- [x] Build succeeds: `npm run typecheck && npm run build`

**Dependencies:** Task 1

**Files likely touched:**
- `src/session/metrics.ts`
- `tests/metrics.test.ts`

**Estimated scope:** Small (2 files)

---

## Checkpoint: After Tasks 1–3
- [x] `npm run typecheck && npm run lint && npm test && npm run build` pass
- [x] FTMS `0x2AD1` parser and metrics calculations verified against spec edge cases

---

## Phase 2: Live HUD & Recording

## Task 4: Decoupled session recorder state machine + unit tests

**Description:** Implement the workout session recorder (`disconnected` → `ready` → `recording` → `paused` → `finished`) decoupled from live telemetry, supporting hands-free auto-start on first stroke, 5s inactivity auto-pause, resume on next stroke, positive `totalDistance` delta tracking, and 1 Hz sample downsampling.

**Acceptance criteria:**
- [x] Auto-starts on first active stroke and auto-pauses after 5s of zero activity; resumes cleanly on next stroke
- [x] Computes session distance from positive deltas so rower console resets never corrupt totals
- [x] Downsamples time-series samples to ~1 Hz and produces complete session summaries on finish

**Verification:**
- [x] Tests pass: `npx vitest run tests/recorder.test.ts`
- [x] Build succeeds: `npm run typecheck && npm run build`

**Dependencies:** Task 2, Task 3

**Files likely touched:**
- `src/session/recorder.ts`
- `tests/recorder.test.ts`

**Estimated scope:** Small (2 files)

---

## Task 5: Web Bluetooth FTMS client + Mock Rower Simulator

**Description:** Implement the Web Bluetooth GATT `0x1826` / `0x2AD1` client (with primary filtered discovery, "Show all Bluetooth devices" fallback, and disconnect/reconnect handling) alongside a Mock Rower Simulator emitting realistic binary FTMS `0x2AD1` `DataView` frames through `parseRowerData()`.

**Acceptance criteria:**
- [x] `BleClient` supports filtered `0x1826` discovery, `acceptAllDevices` fallback, and reconnect notifications
- [x] `MockRower` generates realistic binary `DataView` packets (warm-up, steady-state, pause, resume) fed through `parseRowerData()`

**Verification:**
- [x] Tests pass: `npm test`
- [x] Build succeeds: `npm run typecheck && npm run lint && npm run build`

**Dependencies:** Task 2

**Files likely touched:**
- `src/ble/ble-client.ts`
- `src/ble/mock-rower.ts`

**Estimated scope:** Small (2 files)

---

## Task 6: Live landscape HUD, Screen Wake Lock & BLE Debug Inspector

**Description:** Build the OLED dark landscape HUD (`SPM` and `500m Split` primary, `Watts` prominent third, `Elapsed Time` and `Distance` secondary), Screen Wake Lock lifecycle with `visibilitychange` re-acquisition, disconnect/reconnect banner, top navigation bar, and collapsible BLE Debug Inspector.

**Acceptance criteria:**
- [x] Live HUD updates immediately on BLE/Mock packets independently of recorder state
- [x] Screen Wake Lock acquired when connected/recording and re-acquired on foreground return
- [x] Collapsible BLE Debug Inspector shows raw hex bytes, flag bits, and parsed fields; zero `innerHTML` usage

**Verification:**
- [x] Checks pass: `npm run typecheck && npm run lint && npm test && npm run build`
- [ ] Manual check: Simulated row in landscape (`915×412`) renders cleanly with >= 48px touch targets

**Dependencies:** Task 4, Task 5

**Files likely touched:**
- `src/ui/hud-view.ts`
- `src/styles/main.css`
- `src/main.ts`

**Estimated scope:** Medium (3 files)

---

## Checkpoint: After Tasks 4–6
- [x] End-to-end simulated row updates live landscape HUD, auto-starts, auto-pauses, and resets cleanly
- [x] `npm run typecheck && npm run lint && npm test && npm run build` pass

---

## Phase 3: Storage, History, Trends & Export

## Task 7: IndexedDB session repository + unit tests

**Description:** Implement a typed IndexedDB wrapper (`rower-tracker-db`) for saving, listing (reverse-chronological), reading, updating notes, and deleting workout sessions offline.

**Acceptance criteria:**
- [x] Persists full `WorkoutSession` records (summary + 1 Hz samples + optional note) in IndexedDB
- [x] Lists sessions newest-first and supports delete by ID

**Verification:**
- [x] Tests pass: `npx vitest run tests/db.test.ts` (using `fake-indexeddb`)
- [x] Build succeeds: `npm run typecheck && npm run build`

**Dependencies:** Task 4

**Files likely touched:**
- `src/storage/db.ts`
- `tests/db.test.ts`

**Estimated scope:** Small (2 files)

---

## Task 8: Sanitized CSV exporter + unit tests

**Description:** Implement single-session 1 Hz time-series CSV and all-sessions summary CSV serializers with formula-injection escaping (`=`, `+`, `-`, `@`, `\t`, `\r` prefixed with `'`) and browser file download helper.

**Acceptance criteria:**
- [x] Exports valid RFC-4180 quoted CSV for both single-session samples and multi-session summaries
- [x] Escapes formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`) on string fields

**Verification:**
- [x] Tests pass: `npx vitest run tests/csv.test.ts`
- [x] Build succeeds: `npm run typecheck && npm run build`

**Dependencies:** Task 4

**Files likely touched:**
- `src/storage/csv.ts`
- `tests/csv.test.ts`

**Estimated scope:** Small (2 files)

---

## Task 9: Post-workout Summary Modal wired to finish & IndexedDB

**Description:** Build the post-workout summary modal displaying **Total Distance (m)** as the hero number (for Garmin Connect entry), duration, avg split, avg watts, avg SPM, total strokes, optional note input, Save/Export CSV actions, and wire it into `Finish & Save`.

**Acceptance criteria:**
- [x] Tapping `Finish & Save` opens the summary with prominent Total Distance (m) and persists to IndexedDB
- [x] User can edit/save an optional note and export the finished workout as CSV

**Verification:**
- [x] Checks pass: `npm run typecheck && npm run lint && npm test && npm run build`
- [ ] Manual check: Complete simulated row → Finish & Save → reload page → session persists

**Dependencies:** Task 6, Task 7, Task 8

**Files likely touched:**
- `src/ui/summary-modal.ts`
- `src/main.ts`
- `src/styles/main.css`

**Estimated scope:** Medium (3 files)

---

## Task 10: Inline SVG chart builder, History view & Trends view

**Description:** Build a lightweight, dependency-free inline SVG chart builder (`createElementNS`) and wire the **History** view (session list, per-workout split/watts/SPM SVG chart, delete, export CSV) and **Trends** view (over-time Avg Split, Avg Watts, and Total Distance charts).

**Acceptance criteria:**
- [x] History view lists saved sessions newest-first with per-workout SVG chart, delete confirmation, and CSV export
- [x] Trends view renders over-time inline SVG charts for Avg 500m Split, Avg Watts, and Total Distance
- [x] Zero `innerHTML` usage and zero CSP violations

**Verification:**
- [x] Checks pass: `npm run typecheck && npm run lint && npm test && npm run build`
- [ ] Manual check: Multiple simulated workouts appear in History and Trends with working SVG charts & CSV exports

**Dependencies:** Task 7, Task 8, Task 9

**Files likely touched:**
- `src/ui/svg-chart.ts`
- `src/ui/history-view.ts`
- `src/ui/trends-view.ts`
- `src/main.ts`
- `src/styles/main.css`

**Estimated scope:** Medium (5 files)

---

## Checkpoint: Complete V1
- [x] All `SPEC.md` success criteria verified (automated checks and live Pooboo BLE hardware test on Pixel 7 Pro verified; post-V1 polish tracked in `SPEC.md` and git history)
- [x] `npm run typecheck && npm run lint && npm test && npm run build` pass
- [x] Offline PWA manifest, Service Worker, and strict CSP verified
