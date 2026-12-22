# Implementation Plan: Rower Tracker PWA — V1

Source spec: [SPEC.md](../SPEC.md)

## Overview

Build a lightweight, ad-free, 100% client-side, landscape-first Web Bluetooth PWA for Pixel 7 Pro (Chrome) connecting to a Pooboo Dual Scull rowing machine (FTMS `0x1826` / Rower Data `0x2AD1`), with local IndexedDB workout storage, inline SVG History & Trends charts, sanitized CSV export, and automated GitHub Pages deployment.

## Architecture Decisions

- **Decoupled Telemetry vs. Session Recording:** Live BLE frames (`ble/` → `ui/`) always update the HUD immediately regardless of recorder state (`ready` → `recording` → `paused` → `finished`), making future switches between auto-start and manual Start/Stop trivial (~10 lines).
- **Zero Runtime Dependencies:** Vanilla TypeScript + DOM APIs (`createElement` / `textContent`) + inline SVG (`createElementNS`) eliminate third-party bundle bloat, XSS sinks, and supply-chain surface.
- **GitHub Pages Subpath & Strict `<meta>` CSP:** Vite configured with `base: '/rower_tracker/'`, relative PWA manifest/SW paths (`./`), and `<meta http-equiv="Content-Security-Policy">` with `connect-src 'none'`.
- **Built-in Mock Rower Simulator:** Emits binary FTMS `0x2AD1` `DataView` frames through the exact same `parseRowerData()` pipeline so desktop and CI verification test the real parser and recorder end-to-end.

## Task List

### Phase 1: Foundation
- [x] Task 1: Project scaffolding (Vite + TypeScript strict + Vitest + ESLint + PWA shell + GitHub Pages workflow)
- [x] Task 2: FTMS `0x2AD1` binary parser (`src/ble/ftms-parser.ts`) + unit tests (`tests/ftms-parser.test.ts`)
- [x] Task 3: Metrics & Concept2 watts fallback (`src/session/metrics.ts`) + unit tests (`tests/metrics.test.ts`)

### Checkpoint: Foundation
- [x] `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` all pass

### Phase 2: Live HUD & Recording
- [x] Task 4: Decoupled session recorder state machine (`src/session/recorder.ts`) + unit tests (`tests/recorder.test.ts`)
- [x] Task 5: Web Bluetooth FTMS client (`src/ble/ble-client.ts`) + Mock Rower Simulator (`src/ble/mock-rower.ts`)
- [x] Task 6: Live landscape HUD, Screen Wake Lock & BLE Debug Inspector (`src/ui/hud-view.ts`, `src/styles/main.css`, `src/main.ts`)

### Checkpoint: Core Live Flow
- [x] End-to-end simulated row updates landscape HUD, auto-starts/auto-pauses, and passes all checks

### Phase 3: Storage, History, Trends & Export
- [x] Task 7: IndexedDB session repository (`src/storage/db.ts`) + unit tests (`tests/db.test.ts`)
- [x] Task 8: Sanitized CSV exporter (`src/storage/csv.ts`) + unit tests (`tests/csv.test.ts`)
- [x] Task 9: Post-workout Summary Modal (`src/ui/summary-modal.ts`) wired to recorder finish & IndexedDB
- [x] Task 10: Inline SVG chart builder (`src/ui/svg-chart.ts`), History view (`src/ui/history-view.ts`), and Trends view (`src/ui/trends-view.ts`)

### Checkpoint: Complete V1
- [x] All acceptance criteria in `SPEC.md` met, offline PWA & strict CSP verified

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Pooboo Dual Scull omits `0x1826` in BLE scan packet | High | Include secondary "Show all Bluetooth devices" (`acceptAllDevices: true, optionalServices: [0x1826]`) button |
| Pooboo FTMS `0x2AD1` Bit 0 (`More Data`) or optional flags differ from standard | High | Strictly follow inverted Bit 0 spec, bounds-check `DataView`, and ship built-in BLE Debug Inspector for raw hex verification |
| Pooboo omits native Watts (Bit 5) | Med | Automatically derive watts from valid 500m split (`60–600s`) via `2.80 / (split/500)^3` and tag as derived |
| Mid-workout BLE drop or rower console counter reset | Med | Sum positive `totalDistance` deltas only and preserve session state across brief BLE disconnects |

## Open Questions

- [x] Resolved on physical Pixel 7 Pro + Pooboo Dual Scull test: `0x1826` is advertised directly, `0x2AD1` emits alternating multipart packets (handled by `RowerDataMerger`), and native Watts (Bit 5) is populated. See [SPEC.md](../SPEC.md) for post-V1 updates.
