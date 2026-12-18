export const FTMS_SERVICE_UUID = 0x1826;
export const FTMS_ROWER_DATA_UUID = 0x2ad1;

export const FTMS_FLAGS = {
  MORE_DATA: 1 << 0,
  AVG_STROKE_RATE: 1 << 1,
  TOTAL_DISTANCE: 1 << 2,
  INSTANTANEOUS_PACE: 1 << 3,
  AVG_PACE: 1 << 4,
  INSTANTANEOUS_POWER: 1 << 5,
  AVG_POWER: 1 << 6,
  RESISTANCE_LEVEL: 1 << 7,
  EXPENDED_ENERGY: 1 << 8,
  HEART_RATE: 1 << 9,
  METABOLIC_EQUIVALENT: 1 << 10,
  ELAPSED_TIME: 1 << 11,
  REMAINING_TIME: 1 << 12,
} as const;

export interface ExpendedEnergy {
  totalKcal: number;
  perHourKcal: number;
  perMinuteKcal: number;
}

export interface RowerData {
  flags: number;
  rawHex: string;
  strokeRateSpm?: number;
  strokeCount?: number;
  averageStrokeRateSpm?: number;
  totalDistanceMeters?: number;
  instantaneousPaceSec?: number;
  averagePaceSec?: number;
  instantaneousPowerWatts?: number;
  averagePowerWatts?: number;
  resistanceLevel?: number;
  expendedEnergy?: ExpendedEnergy;
  heartRateBpm?: number;
  metabolicEquivalent?: number;
  elapsedTimeSec?: number;
  remainingTimeSec?: number;
}

export type ParseResult =
  | { ok: true; data: RowerData }
  | { ok: false; error: string; rawHex: string };

const OPTIONAL_FLAG_LABELS: ReadonlyArray<readonly [number, string]> = [
  [FTMS_FLAGS.AVG_STROKE_RATE, 'Average Stroke Rate (Bit 1)'],
  [FTMS_FLAGS.TOTAL_DISTANCE, 'Total Distance (Bit 2)'],
  [FTMS_FLAGS.INSTANTANEOUS_PACE, 'Instantaneous Pace (Bit 3)'],
  [FTMS_FLAGS.AVG_PACE, 'Average Pace (Bit 4)'],
  [FTMS_FLAGS.INSTANTANEOUS_POWER, 'Instantaneous Power (Bit 5)'],
  [FTMS_FLAGS.AVG_POWER, 'Average Power (Bit 6)'],
  [FTMS_FLAGS.RESISTANCE_LEVEL, 'Resistance Level (Bit 7)'],
  [FTMS_FLAGS.EXPENDED_ENERGY, 'Expended Energy (Bit 8)'],
  [FTMS_FLAGS.HEART_RATE, 'Heart Rate (Bit 9)'],
  [FTMS_FLAGS.METABOLIC_EQUIVALENT, 'Metabolic Equivalent (Bit 10)'],
  [FTMS_FLAGS.ELAPSED_TIME, 'Elapsed Time (Bit 11)'],
  [FTMS_FLAGS.REMAINING_TIME, 'Remaining Time (Bit 12)'],
];

/** Formats a DataView slice as uppercase space-separated hex bytes. */
export function formatDataViewHex(view: DataView): string {
  const hexBytes: string[] = [];
  for (let i = 0; i < view.byteLength; i += 1) {
    hexBytes.push(view.getUint8(i).toString(16).toUpperCase().padStart(2, '0'));
  }
  return hexBytes.join(' ');
}

/** Returns human-readable labels for the active FTMS Rower Data flag bits. */
export function decodeFlags(flags: number): string[] {
  const labels: string[] = [
    (flags & FTMS_FLAGS.MORE_DATA) === 0
      ? 'Stroke Rate & Count (Bit 0 = 0)'
      : 'More Data / Stroke Rate & Count omitted (Bit 0 = 1)',
  ];

  for (const [bit, label] of OPTIONAL_FLAG_LABELS) {
    if ((flags & bit) !== 0) {
      labels.push(label);
    }
  }

  return labels;
}

class BoundedReader {
  private offset = 0;

  constructor(private readonly view: DataView) {}

  private ensure(byteCount: number, fieldName: string): void {
    if (this.offset + byteCount > this.view.byteLength) {
      throw new RangeError(
        `Truncated FTMS 0x2AD1 packet reading ${fieldName} at offset ${this.offset} (need ${byteCount}B, have ${this.view.byteLength}B)`,
      );
    }
  }

  readUint8(fieldName: string): number {
    this.ensure(1, fieldName);
    const val = this.view.getUint8(this.offset);
    this.offset += 1;
    return val;
  }

  readUint16(fieldName: string): number {
    this.ensure(2, fieldName);
    const val = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return val;
  }

  readInt16(fieldName: string): number {
    this.ensure(2, fieldName);
    const val = this.view.getInt16(this.offset, true);
    this.offset += 2;
    return val;
  }

  readUint24(fieldName: string): number {
    this.ensure(3, fieldName);
    const b0 = this.view.getUint8(this.offset);
    const b1 = this.view.getUint8(this.offset + 1);
    const b2 = this.view.getUint8(this.offset + 2);
    this.offset += 3;
    return b0 | (b1 << 8) | (b2 << 16);
  }
}

/**
 * Decodes an FTMS Rower Data (0x2AD1) characteristic notification payload.
 * Bit 0 (More Data) is inverted per FTMS spec: 0 = Stroke Rate & Count present.
 */
export function parseRowerData(view: DataView): ParseResult {
  const rawHex = formatDataViewHex(view);
  const reader = new BoundedReader(view);

  try {
    const flags = reader.readUint16('flags');
    const data: RowerData = { flags, rawHex };

    // Bit 0 (More Data) is INVERTED: 0 means Stroke Rate and Stroke Count are present.
    if ((flags & FTMS_FLAGS.MORE_DATA) === 0) {
      data.strokeRateSpm = reader.readUint8('strokeRate') * 0.5;
      data.strokeCount = reader.readUint16('strokeCount');
    }

    if ((flags & FTMS_FLAGS.AVG_STROKE_RATE) !== 0) {
      data.averageStrokeRateSpm = reader.readUint8('averageStrokeRate') * 0.5;
    }

    if ((flags & FTMS_FLAGS.TOTAL_DISTANCE) !== 0) {
      data.totalDistanceMeters = reader.readUint24('totalDistance');
    }

    if ((flags & FTMS_FLAGS.INSTANTANEOUS_PACE) !== 0) {
      data.instantaneousPaceSec = reader.readUint16('instantaneousPace');
    }

    if ((flags & FTMS_FLAGS.AVG_PACE) !== 0) {
      data.averagePaceSec = reader.readUint16('averagePace');
    }

    if ((flags & FTMS_FLAGS.INSTANTANEOUS_POWER) !== 0) {
      data.instantaneousPowerWatts = reader.readInt16('instantaneousPower');
    }

    if ((flags & FTMS_FLAGS.AVG_POWER) !== 0) {
      data.averagePowerWatts = reader.readInt16('averagePower');
    }

    if ((flags & FTMS_FLAGS.RESISTANCE_LEVEL) !== 0) {
      data.resistanceLevel = reader.readInt16('resistanceLevel');
    }

    if ((flags & FTMS_FLAGS.EXPENDED_ENERGY) !== 0) {
      data.expendedEnergy = {
        totalKcal: reader.readUint16('totalEnergy'),
        perHourKcal: reader.readUint16('energyPerHour'),
        perMinuteKcal: reader.readUint8('energyPerMinute'),
      };
    }

    if ((flags & FTMS_FLAGS.HEART_RATE) !== 0) {
      data.heartRateBpm = reader.readUint8('heartRate');
    }

    if ((flags & FTMS_FLAGS.METABOLIC_EQUIVALENT) !== 0) {
      data.metabolicEquivalent = reader.readUint8('metabolicEquivalent') * 0.1;
    }

    if ((flags & FTMS_FLAGS.ELAPSED_TIME) !== 0) {
      data.elapsedTimeSec = reader.readUint16('elapsedTime');
    }

    if ((flags & FTMS_FLAGS.REMAINING_TIME) !== 0) {
      data.remainingTimeSec = reader.readUint16('remainingTime');
    }

    return { ok: true, data };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown FTMS parse error';
    return { ok: false, error: message, rawHex };
  }
}

export interface RowerDataMergerOptions {
  staleTimeoutMs?: number;
}

type InstantaneousField = 'strokeRateSpm' | 'instantaneousPaceSec' | 'instantaneousPowerWatts';

const INSTANTANEOUS_FIELDS: readonly InstantaneousField[] = [
  'strokeRateSpm',
  'instantaneousPaceSec',
  'instantaneousPowerWatts',
];

const OPTIONAL_FIELDS: ReadonlyArray<Exclude<keyof RowerData, 'flags' | 'rawHex'>> = [
  'strokeRateSpm',
  'strokeCount',
  'averageStrokeRateSpm',
  'totalDistanceMeters',
  'instantaneousPaceSec',
  'averagePaceSec',
  'instantaneousPowerWatts',
  'averagePowerWatts',
  'resistanceLevel',
  'expendedEnergy',
  'heartRateBpm',
  'metabolicEquivalent',
  'elapsedTimeSec',
  'remainingTimeSec',
];

const DEFAULT_MERGER_STALE_TIMEOUT_MS = 3_000;

/**
 * Merges multipart FTMS 0x2AD1 notifications (common on BLE 4.0 rowers like
 * the Pooboo Dual Scull that split SPM/Energy and Distance/Pace/Power across
 * alternating packets) while expiring stale instantaneous metrics.
 */
export class RowerDataMerger {
  private readonly staleTimeoutMs: number;
  private cached: Partial<Omit<RowerData, 'flags' | 'rawHex'>> = {};
  private instantaneousSeenAt: Partial<Record<InstantaneousField, number>> = {};

  constructor(options: RowerDataMergerOptions = {}) {
    this.staleTimeoutMs = options.staleTimeoutMs ?? DEFAULT_MERGER_STALE_TIMEOUT_MS;
  }

  merge(reading: RowerData, nowMs: number): RowerData {
    for (const key of OPTIONAL_FIELDS) {
      const value = reading[key];
      if (value !== undefined) {
        (this.cached as Record<string, unknown>)[key] = value;
      }
    }

    for (const key of INSTANTANEOUS_FIELDS) {
      if (reading[key] !== undefined) {
        this.instantaneousSeenAt[key] = nowMs;
      } else {
        const seenAt = this.instantaneousSeenAt[key];
        if (seenAt !== undefined && nowMs - seenAt > this.staleTimeoutMs) {
          delete this.cached[key];
          delete this.instantaneousSeenAt[key];
        }
      }
    }

    return {
      ...this.cached,
      flags: reading.flags,
      rawHex: reading.rawHex,
    };
  }

  reset(): void {
    this.cached = {};
    this.instantaneousSeenAt = {};
  }
}
