import type { RowerData } from '../ble/ftms-parser';
import {
  computeAverageSplitSec,
  MAX_VALID_PACE_SEC,
  MIN_VALID_PACE_SEC,
  resolvePower,
  type PowerSource,
} from './metrics';

export type RecorderState = 'disconnected' | 'ready' | 'recording' | 'paused' | 'finished';
export type DistanceMode = 'pace' | 'raw';

export interface WorkoutSample {
  t: number;
  spm: number | null;
  splitSec: number | null;
  watts: number | null;
  powerSource: PowerSource;
  distanceM: number;
}

export interface WorkoutSession {
  id: string;
  startedAt: number;
  endedAt: number;
  activeDurationSec: number;
  totalDistanceMeters: number;
  totalStrokes: number;
  avgSplitSec: number | null;
  avgWatts: number | null;
  avgSpm: number | null;
  note: string;
  samples: WorkoutSample[];
}

export interface RecorderSnapshot {
  state: RecorderState;
  activeDurationSec: number;
  totalDistanceMeters: number;
  totalStrokes: number;
  sampleCount: number;
}

export interface RecorderOptions {
  autoStart?: boolean;
  inactivityTimeoutMs?: number;
  distanceMode?: DistanceMode;
}

const DEFAULT_INACTIVITY_TIMEOUT_MS = 5_000;
const MAX_PACE_INTEGRATION_DT_SEC = 5;

function generateSessionId(startedAt: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `session-${startedAt}-${Math.random().toString(36).slice(2, 8)}`;
}

function averageOf(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  let sum = 0;
  for (const val of values) {
    sum += val;
  }
  return sum / values.length;
}

/**
 * Decoupled workout session recorder state machine.
 * Live BLE telemetry always updates the HUD separately; this class tracks
 * workout lifecycle, distance/stroke deltas, auto-pause, and 1 Hz samples.
 */
export class SessionRecorder {
  private readonly autoStart: boolean;
  private readonly inactivityTimeoutMs: number;
  private readonly distanceMode: DistanceMode;

  private state: RecorderState = 'disconnected';
  private manualPause = false;
  private startedAt: number | null = null;
  private segmentStartMs: number | null = null;
  private accumulatedActiveMs = 0;
  private lastActiveMs: number | null = null;
  private lastKnownMs: number | null = null;
  private lastDistanceTickMs: number | null = null;

  private totalDistanceMeters = 0;
  private totalStrokes = 0;
  private lastRawDistance: number | null = null;
  private lastRawStrokeCount: number | null = null;
  private lastReadyReading: RowerData | undefined;

  private samples: WorkoutSample[] = [];
  private lastSampleSec = -1;

  constructor(options: RecorderOptions = {}) {
    this.autoStart = options.autoStart ?? true;
    this.inactivityTimeoutMs = options.inactivityTimeoutMs ?? DEFAULT_INACTIVITY_TIMEOUT_MS;
    this.distanceMode = options.distanceMode ?? 'pace';
  }

  getSnapshot(nowMs?: number): RecorderSnapshot {
    const effectiveNowMs = nowMs ?? this.lastKnownMs ?? undefined;
    const activeMs =
      effectiveNowMs !== undefined ? this.getActiveDurationMs(effectiveNowMs) : this.accumulatedActiveMs;
    return {
      state: this.state,
      activeDurationSec: Math.round(activeMs / 1000),
      totalDistanceMeters: Math.round(this.totalDistanceMeters),
      totalStrokes: this.totalStrokes,
      sampleCount: this.samples.length,
    };
  }

  onConnect(): void {
    // Re-anchor raw console counters so reconnects never produce phantom deltas.
    this.lastRawDistance = null;
    this.lastRawStrokeCount = null;
    this.lastReadyReading = undefined;

    if (this.state === 'disconnected' || this.state === 'finished') {
      this.state = 'ready';
    }
  }

  onDisconnect(nowMs: number): void {
    this.lastKnownMs = nowMs;
    this.lastRawDistance = null;
    this.lastRawStrokeCount = null;
    this.lastReadyReading = undefined;

    if (this.state === 'recording') {
      this.pauseInternal(nowMs, false);
      return;
    }

    if (this.state === 'ready') {
      this.state = 'disconnected';
    }
  }

  startManual(nowMs: number): void {
    if (this.state !== 'ready') {
      return;
    }
    this.lastKnownMs = nowMs;
    this.beginRecording(nowMs, this.lastReadyReading);
  }

  pauseManual(nowMs: number): void {
    if (this.state !== 'recording') {
      return;
    }
    this.lastKnownMs = nowMs;
    this.pauseInternal(nowMs, true);
  }

  resume(nowMs: number): void {
    if (this.state !== 'paused') {
      return;
    }
    this.lastKnownMs = nowMs;
    this.manualPause = false;
    this.state = 'recording';
    this.segmentStartMs = nowMs;
    this.lastActiveMs = nowMs;
    this.lastDistanceTickMs = nowMs;
  }

  onTelemetry(reading: RowerData, nowMs: number): void {
    if (this.state === 'disconnected' || this.state === 'finished') {
      return;
    }

    this.lastKnownMs = nowMs;
    const activeStroke = this.isActiveStroke(reading);

    if (this.state === 'ready') {
      if (this.autoStart && activeStroke) {
        this.beginRecording(nowMs, reading);
        this.recordSampleIfDue(reading, nowMs);
      } else {
        this.lastReadyReading = reading;
      }
      return;
    }

    if (this.state === 'paused') {
      if (!this.manualPause && activeStroke) {
        this.resume(nowMs);
        this.anchorOrAccumulateCounters(reading, nowMs);
        this.recordSampleIfDue(reading, nowMs);
      }
      return;
    }

    // state === 'recording'
    this.anchorOrAccumulateCounters(reading, nowMs);

    if (activeStroke) {
      this.lastActiveMs = nowMs;
    }

    this.recordSampleIfDue(reading, nowMs);

    if (!activeStroke && this.shouldAutoPause(nowMs)) {
      this.pauseInternal(nowMs, false);
    }
  }

  tick(nowMs: number): void {
    this.lastKnownMs = nowMs;
    if (this.state === 'recording' && this.shouldAutoPause(nowMs)) {
      this.pauseInternal(nowMs, false);
    }
  }

  finish(nowMs: number): WorkoutSession {
    this.lastKnownMs = nowMs;
    if (this.state === 'recording') {
      this.accumulatedActiveMs = this.getActiveDurationMs(nowMs);
      this.segmentStartMs = null;
    }

    this.state = 'finished';
    this.manualPause = false;

    const startedAt = this.startedAt ?? nowMs;
    const activeDurationSec = Math.round(this.accumulatedActiveMs / 1000);
    const roundedDistance = Math.round(this.totalDistanceMeters);
    const avgSplitSec = computeAverageSplitSec(roundedDistance, activeDurationSec);

    const wattValues = this.samples
      .map((s) => s.watts)
      .filter((w): w is number => w !== null && w > 0);
    const spmValues = this.samples
      .map((s) => s.spm)
      .filter((s): s is number => s !== null && s > 0);

    const rawAvgWatts = averageOf(wattValues);
    const rawAvgSpm = averageOf(spmValues);

    return {
      id: generateSessionId(startedAt),
      startedAt,
      endedAt: nowMs,
      activeDurationSec,
      totalDistanceMeters: roundedDistance,
      totalStrokes: this.totalStrokes,
      avgSplitSec: avgSplitSec !== null ? Math.round(avgSplitSec * 10) / 10 : null,
      avgWatts: rawAvgWatts !== null ? Math.round(rawAvgWatts) : null,
      avgSpm: rawAvgSpm !== null ? Math.round(rawAvgSpm * 10) / 10 : null,
      note: '',
      samples: [...this.samples],
    };
  }

  reset(isConnected: boolean): void {
    this.state = isConnected ? 'ready' : 'disconnected';
    this.manualPause = false;
    this.startedAt = null;
    this.segmentStartMs = null;
    this.accumulatedActiveMs = 0;
    this.lastActiveMs = null;
    this.lastKnownMs = null;
    this.lastDistanceTickMs = null;
    this.totalDistanceMeters = 0;
    this.totalStrokes = 0;
    this.lastRawDistance = null;
    this.lastRawStrokeCount = null;
    this.lastReadyReading = undefined;
    this.samples = [];
    this.lastSampleSec = -1;
  }

  private beginRecording(nowMs: number, initialReading?: RowerData): void {
    this.state = 'recording';
    this.manualPause = false;
    this.startedAt = nowMs;
    this.segmentStartMs = nowMs;
    this.accumulatedActiveMs = 0;
    this.lastActiveMs = nowMs;
    this.lastDistanceTickMs = nowMs;
    this.totalDistanceMeters = 0;
    this.totalStrokes = 0;
    this.samples = [];
    this.lastSampleSec = -1;

    this.lastRawDistance = initialReading?.totalDistanceMeters ?? null;
    this.lastRawStrokeCount = initialReading?.strokeCount ?? null;
  }

  private pauseInternal(nowMs: number, manual: boolean): void {
    this.accumulatedActiveMs = this.getActiveDurationMs(nowMs);
    this.segmentStartMs = null;
    this.lastDistanceTickMs = null;
    this.state = 'paused';
    this.manualPause = manual;
  }

  private getActiveDurationMs(nowMs: number): number {
    if (this.state === 'recording' && this.segmentStartMs !== null) {
      return this.accumulatedActiveMs + Math.max(0, nowMs - this.segmentStartMs);
    }
    return this.accumulatedActiveMs;
  }

  private shouldAutoPause(nowMs: number): boolean {
    return (
      this.lastActiveMs !== null &&
      nowMs - this.lastActiveMs >= this.inactivityTimeoutMs
    );
  }

  private isActiveStroke(reading: RowerData): boolean {
    if (reading.strokeRateSpm !== undefined && reading.strokeRateSpm > 0) {
      return true;
    }
    if (
      this.lastRawStrokeCount !== null &&
      reading.strokeCount !== undefined &&
      reading.strokeCount > this.lastRawStrokeCount
    ) {
      return true;
    }
    return false;
  }

  private anchorOrAccumulateCounters(reading: RowerData, nowMs: number): void {
    const validPace =
      reading.instantaneousPaceSec !== undefined &&
      Number.isFinite(reading.instantaneousPaceSec) &&
      reading.instantaneousPaceSec >= MIN_VALID_PACE_SEC &&
      reading.instantaneousPaceSec <= MAX_VALID_PACE_SEC
        ? reading.instantaneousPaceSec
        : null;

    if (this.distanceMode === 'pace' && validPace !== null) {
      if (this.lastDistanceTickMs !== null) {
        const dtSec = Math.min(
          MAX_PACE_INTEGRATION_DT_SEC,
          Math.max(0, (nowMs - this.lastDistanceTickMs) / 1000),
        );
        this.totalDistanceMeters += (500 / validPace) * dtSec;
      }
      if (reading.totalDistanceMeters !== undefined) {
        this.lastRawDistance = reading.totalDistanceMeters;
      }
    } else if (reading.totalDistanceMeters !== undefined) {
      if (this.lastRawDistance !== null && reading.totalDistanceMeters >= this.lastRawDistance) {
        this.totalDistanceMeters += reading.totalDistanceMeters - this.lastRawDistance;
      }
      this.lastRawDistance = reading.totalDistanceMeters;
    }

    this.lastDistanceTickMs = nowMs;

    if (reading.strokeCount !== undefined) {
      if (this.lastRawStrokeCount !== null && reading.strokeCount >= this.lastRawStrokeCount) {
        this.totalStrokes += reading.strokeCount - this.lastRawStrokeCount;
      }
      this.lastRawStrokeCount = reading.strokeCount;
    }
  }

  private recordSampleIfDue(reading: RowerData, nowMs: number): void {
    const activeSec = Math.floor(this.getActiveDurationMs(nowMs) / 1000);
    if (activeSec <= this.lastSampleSec) {
      return;
    }
    this.lastSampleSec = activeSec;

    const validPace =
      reading.instantaneousPaceSec !== undefined &&
      reading.instantaneousPaceSec >= MIN_VALID_PACE_SEC &&
      reading.instantaneousPaceSec <= MAX_VALID_PACE_SEC
        ? reading.instantaneousPaceSec
        : null;

    const power = resolvePower(reading.instantaneousPowerWatts, validPace);
    const spm =
      reading.strokeRateSpm !== undefined && reading.strokeRateSpm > 0
        ? Math.round(reading.strokeRateSpm * 10) / 10
        : null;

    this.samples.push({
      t: activeSec,
      spm,
      splitSec: validPace,
      watts: power.watts,
      powerSource: power.source,
      distanceM: Math.round(this.totalDistanceMeters),
    });
  }
}
