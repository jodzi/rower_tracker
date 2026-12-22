# GEMINI.md — Rower Tracker PWA

This repository contains a lightweight, 100% client-side, dual-orientation (landscape-first) Web Bluetooth PWA for **Pixel 7 Pro (Chrome)** that connects to a **Pooboo Dual Scull** rowing machine (`0x1826` FTMS / `0x2AD1` Rower Data).

See [SPEC.md](./SPEC.md) for the complete product and technical specification (source of truth).

---

## Tech Stack & Architecture

- **Build & Language:** Vite + TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`)
- **UI & Charts:** Vanilla DOM + CSS + inline SVG (zero heavy frameworks, minimal dependencies)
- **Storage:** Local IndexedDB only (no backend, no accounts, no external APIs)
- **Testing:** Vitest
- **Key Invariant:** **Live telemetry is decoupled from session recording.** Incoming BLE packets always update the live HUD immediately (`ble/` → `ui/`), independently of the session recorder state machine (`session/recorder.ts`). Do not couple HUD display updates to `recording` state.

---

## Commands

```bash
npm run dev        # Start Vite dev server
npm run typecheck  # tsc --noEmit
npm run lint       # Run linter
npm test           # Run Vitest unit tests
npm run build      # Build production PWA bundle
npm run preview    # Preview production bundle
```

---

## Critical Domain & Security Rules

1. **FTMS `0x2AD1` Bit 0 (`More Data`) is INVERTED & Multipart Merging:**
   - When `flags & 0x0001 === 0`, `Stroke Rate` (`uint8`, `0.5` SPM units) and `Stroke Count` (`uint16`) **ARE present**.
   - When `flags & 0x0001 === 1`, those two fields are **omitted**.
   - The Pooboo Dual Scull emits alternating multipart `0x2AD1` notifications (e.g., `0x0B00` for SPM/strokes/energy/elapsed vs. `Bit 0 = 1` for distance/pace/power); always pass raw packets through `RowerDataMerger` before updating the HUD or recorder.
   - Always bounds-check `DataView.byteLength` before reading any field.
2. **Pace-Integrated Distance (Raw Delta Fallback):** The Pooboo's raw `totalDistance` ticks in 10m chunks and runs ~35% short of its own 500m split. Default `SessionRecorder` (`distanceMode: 'pace'`) integrates `(500 / instantaneousPaceSec) * dtSec` while recording (paused gaps excluded) and falls back to positive `totalDistance` deltas when pace is absent or `distanceMode: 'raw'`.
3. **Watts Fallback:** Use native FTMS Instantaneous Power (Bit 5) when present and `> 0`; otherwise derive from valid 500m split (`60–600s`) using `Math.round(2.80 / Math.pow(paceSeconds / 500, 3))` and mark as derived.
4. **Strict CSP & Zero Network:** Never add external CDNs, analytics, ads, or outbound `fetch`/WebSocket calls (`connect-src 'none'`).
5. **No `innerHTML` with dynamic data:** Always use `document.createElement` and `textContent` (or safe SVG element creation via `createElementNS`).
6. **CSV Formula-Injection Escaping:** Prefix exported cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'`.
7. **PWA Manifest & Service Worker:**
   - Omit `"orientation"` in `public/manifest.webmanifest` so installed Android WebAPKs follow OS/user rotation settings (`android:screenOrientation="user"`).
   - Keep `.webmanifest` network-first in `public/sw.js` and bump `CACHE_NAME` whenever `sw.js` caching behavior or precached shell assets change.
   - Installed Android WebAPKs bake manifest properties at install time; changes like `orientation` require uninstalling and reinstalling the PWA (without clearing Chrome site storage) to take effect.

---

## Boundaries

- **Always:** Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` before finishing code changes; keep `SPEC.md` aligned with implementation changes.
- **Ask First:** Adding npm runtime dependencies, bumping IndexedDB schema versions, modifying CSP/deployment targets.
- **Never:** Commit secrets, disable failing tests, relax CSP, or introduce external runtime dependencies unnecessarily.
