import { computeDerivedWatts } from '../session/metrics';
import type { ConnectionStatus, TelemetryCallbacks, TelemetrySource } from './ble-client';
import { FTMS_FLAGS, parseRowerData } from './ftms-parser';

export interface MockPacketInput {
  strokeRateSpm: number;
  strokeCount: number;
  totalDistanceMeters: number;
  instantaneousPaceSec: number;
  instantaneousPowerWatts?: number;
  elapsedTimeSec: number;
}

export interface MockRowerOptions {
  intervalMs?: number;
  includeNativePower?: boolean;
  deviceName?: string;
}

/**
 * Encodes a valid little-endian FTMS 0x2AD1 Rower Data payload so the simulator
 * exercises the exact same binary parser as physical Bluetooth hardware.
 */
export function encodeRowerDataPacket(input: MockPacketInput): DataView {
  const includePower = input.instantaneousPowerWatts !== undefined;
  const flags =
    FTMS_FLAGS.TOTAL_DISTANCE |
    FTMS_FLAGS.INSTANTANEOUS_PACE |
    FTMS_FLAGS.ELAPSED_TIME |
    (includePower ? FTMS_FLAGS.INSTANTANEOUS_POWER : 0);

  // Bit 0 = 0: flags (2) + strokeRate (1) + strokeCount (2) + distance (3) + pace (2) + [power (2)] + elapsed (2)
  const byteLength = includePower ? 14 : 12;
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);

  let offset = 0;
  view.setUint16(offset, flags, true);
  offset += 2;

  const rawStrokeRate = Math.max(0, Math.min(255, Math.round(input.strokeRateSpm * 2)));
  view.setUint8(offset, rawStrokeRate);
  offset += 1;

  view.setUint16(offset, Math.max(0, Math.round(input.strokeCount)) & 0xffff, true);
  offset += 2;

  const dist = Math.max(0, Math.round(input.totalDistanceMeters)) & 0xffffff;
  view.setUint8(offset, dist & 0xff);
  view.setUint8(offset + 1, (dist >> 8) & 0xff);
  view.setUint8(offset + 2, (dist >> 16) & 0xff);
  offset += 3;

  view.setUint16(offset, Math.max(0, Math.round(input.instantaneousPaceSec)) & 0xffff, true);
  offset += 2;

  if (includePower && input.instantaneousPowerWatts !== undefined) {
    view.setInt16(offset, Math.round(input.instantaneousPowerWatts), true);
    offset += 2;
  }

  view.setUint16(offset, Math.max(0, Math.round(input.elapsedTimeSec)) & 0xffff, true);
  return view;
}

interface SimPhaseTarget {
  spm: number;
  paceSec: number;
}

function getPhaseTarget(tickSec: number): SimPhaseTarget {
  // 50-second repeating Peloton-style cycle:
  // 0-9s warm-up, 10-24s steady, 25-34s demo pause (10s), 35-49s push interval
  const cycleSec = tickSec % 50;
  if (cycleSec < 10) {
    return { spm: 20, paceSec: 145 };
  }
  if (cycleSec < 25) {
    return { spm: 24, paceSec: 125 };
  }
  if (cycleSec < 35) {
    return { spm: 0, paceSec: 0 };
  }
  return { spm: 28, paceSec: 112 };
}

export class MockRower implements TelemetrySource {
  private readonly intervalMs: number;
  private readonly includeNativePower: boolean;
  private readonly deviceName: string;

  private status: ConnectionStatus = 'disconnected';
  private timer: ReturnType<typeof setInterval> | null = null;
  private elapsedSec = 0;
  private strokeCount = 0;
  private strokeAccumulator = 0;
  private distanceMeters = 0;

  constructor(
    private readonly callbacks: TelemetryCallbacks,
    options: MockRowerOptions = {},
  ) {
    this.intervalMs = options.intervalMs ?? 1_000;
    this.includeNativePower = options.includeNativePower ?? true;
    this.deviceName = options.deviceName ?? 'Mock Pooboo Rower';
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getDeviceName(): string | null {
    return this.status === 'disconnected' ? null : this.deviceName;
  }

  async connect(): Promise<void> {
    this.stopTimer();
    this.elapsedSec = 0;
    this.strokeCount = 0;
    this.strokeAccumulator = 0;
    this.distanceMeters = 0;

    this.status = 'connected';
    this.callbacks.onStatusChange('connected', this.deviceName);
    this.emitTick();
    this.timer = setInterval(() => this.emitTick(), this.intervalMs);
  }

  async reconnect(): Promise<void> {
    this.stopTimer();
    this.status = 'connected';
    this.callbacks.onStatusChange('connected', this.deviceName);
    this.timer = setInterval(() => this.emitTick(), this.intervalMs);
  }

  async disconnect(): Promise<void> {
    this.stopTimer();
    this.status = 'disconnected';
    this.callbacks.onStatusChange('disconnected');
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private emitTick(): void {
    const dtSec = this.intervalMs / 1000;
    const target = getPhaseTarget(Math.floor(this.elapsedSec));

    if (target.spm > 0 && target.paceSec > 0) {
      const speedMetersPerSec = 500 / target.paceSec;
      this.distanceMeters += speedMetersPerSec * dtSec;
      this.strokeAccumulator += (target.spm / 60) * dtSec;
      if (this.strokeAccumulator >= 1) {
        const wholeStrokes = Math.floor(this.strokeAccumulator);
        this.strokeCount += wholeStrokes;
        this.strokeAccumulator -= wholeStrokes;
      }
    }

    const derivedWatts = target.paceSec > 0 ? computeDerivedWatts(target.paceSec) : 0;
    const packet = encodeRowerDataPacket({
      strokeRateSpm: target.spm,
      strokeCount: this.strokeCount,
      totalDistanceMeters: Math.round(this.distanceMeters),
      instantaneousPaceSec: target.paceSec,
      instantaneousPowerWatts: this.includeNativePower ? (derivedWatts ?? 0) : undefined,
      elapsedTimeSec: Math.floor(this.elapsedSec),
    });

    this.elapsedSec += dtSec;

    const parsed = parseRowerData(packet);
    if (parsed.ok) {
      this.callbacks.onReading(parsed.data);
    } else {
      this.callbacks.onParseError?.(parsed.error, parsed.rawHex);
    }
  }
}
