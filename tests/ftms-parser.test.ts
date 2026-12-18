import { describe, expect, it } from 'vitest';
import {
  decodeFlags,
  formatDataViewHex,
  FTMS_FLAGS,
  FTMS_ROWER_DATA_UUID,
  FTMS_SERVICE_UUID,
  parseRowerData,
  RowerDataMerger,
} from '../src/ble/ftms-parser';

function toDataView(bytes: number[]): DataView {
  return new DataView(new Uint8Array(bytes).buffer);
}

describe('FTMS 0x2AD1 constants', () => {
  it('exports standard FTMS service and Rower Data UUIDs', () => {
    expect(FTMS_SERVICE_UUID).toBe(0x1826);
    expect(FTMS_ROWER_DATA_UUID).toBe(0x2ad1);
  });
});

describe('formatDataViewHex', () => {
  it('formats bytes as uppercase space-separated hex and respects byteOffset', () => {
    const buffer = new Uint8Array([0xaa, 0xbb, 0x00, 0x0f, 0xff, 0x10]).buffer;
    const sliced = new DataView(buffer, 2, 3);
    expect(formatDataViewHex(sliced)).toBe('00 0F FF');
  });

  it('returns empty string for empty DataView', () => {
    expect(formatDataViewHex(toDataView([]))).toBe('');
  });
});

describe('decodeFlags', () => {
  it('reports Stroke Rate & Count present when Bit 0 is 0', () => {
    const labels = decodeFlags(FTMS_FLAGS.INSTANTANEOUS_PACE);
    expect(labels).toContain('Stroke Rate & Count (Bit 0 = 0)');
    expect(labels).toContain('Instantaneous Pace (Bit 3)');
  });

  it('reports More Data / Stroke Rate & Count omitted when Bit 0 is 1', () => {
    const labels = decodeFlags(FTMS_FLAGS.MORE_DATA | FTMS_FLAGS.TOTAL_DISTANCE);
    expect(labels).toContain('More Data / Stroke Rate & Count omitted (Bit 0 = 1)');
    expect(labels).toContain('Total Distance (Bit 2)');
  });
});

describe('parseRowerData', () => {
  it('parses Stroke Rate and Stroke Count when Bit 0 is 0 (More Data false)', () => {
    // flags = 0x0000 -> Bit 0 = 0
    // strokeRate raw = 49 -> 24.5 SPM
    // strokeCount = 120 (0x0078 LE)
    const view = toDataView([0x00, 0x00, 49, 0x78, 0x00]);
    const result = parseRowerData(view);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.flags).toBe(0x0000);
    expect(result.data.strokeRateSpm).toBe(24.5);
    expect(result.data.strokeCount).toBe(120);
    expect(result.data.rawHex).toBe('00 00 31 78 00');
  });

  it('omits Stroke Rate and Stroke Count when Bit 0 is 1 (More Data true)', () => {
    // flags = Bit 0 (0x0001) | Bit 3 Instantaneous Pace (0x0008) = 0x0009
    // pace = 125 s/500m (0x007D LE) at offset 2
    const view = toDataView([0x09, 0x00, 0x7d, 0x00]);
    const result = parseRowerData(view);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.flags).toBe(0x0009);
    expect(result.data.strokeRateSpm).toBeUndefined();
    expect(result.data.strokeCount).toBeUndefined();
    expect(result.data.instantaneousPaceSec).toBe(125);
  });

  it('parses typical Pooboo packet with uint24 distance > 65535, sint16 power, and elapsed time', () => {
    // flags = Bit 2 (Distance) | Bit 3 (Pace) | Bit 5 (Power) | Bit 11 (Elapsed) = 0x082C (Bit 0 = 0)
    // strokeRate = 56 -> 28.0 SPM
    // strokeCount = 512 (0x0200)
    // totalDistance = 70000 m = 0x011170 -> LE bytes [0x70, 0x11, 0x01]
    // instantaneousPace = 118 s (0x0076)
    // instantaneousPower = 215 W (0x00D7)
    // elapsedTime = 605 s (0x025D)
    const view = toDataView([
      0x2c, 0x08, // flags = 0x082C
      56,         // strokeRate = 28.0 SPM
      0x00, 0x02, // strokeCount = 512
      0x70, 0x11, 0x01, // totalDistance = 70000 m
      0x76, 0x00, // pace = 118 s
      0xd7, 0x00, // power = 215 W
      0x5d, 0x02, // elapsedTime = 605 s
    ]);

    const result = parseRowerData(view);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.strokeRateSpm).toBe(28);
    expect(result.data.strokeCount).toBe(512);
    expect(result.data.totalDistanceMeters).toBe(70000);
    expect(result.data.instantaneousPaceSec).toBe(118);
    expect(result.data.instantaneousPowerWatts).toBe(215);
    expect(result.data.elapsedTimeSec).toBe(605);
  });

  it('parses all optional flags Bits 1 through 12 in exact spec order', () => {
    // Bit 0 = 0 (Stroke Rate + Stroke Count present), Bits 1..12 all = 1 -> 0x1FFE
    const flags =
      FTMS_FLAGS.AVG_STROKE_RATE |
      FTMS_FLAGS.TOTAL_DISTANCE |
      FTMS_FLAGS.INSTANTANEOUS_PACE |
      FTMS_FLAGS.AVG_PACE |
      FTMS_FLAGS.INSTANTANEOUS_POWER |
      FTMS_FLAGS.AVG_POWER |
      FTMS_FLAGS.RESISTANCE_LEVEL |
      FTMS_FLAGS.EXPENDED_ENERGY |
      FTMS_FLAGS.HEART_RATE |
      FTMS_FLAGS.METABOLIC_EQUIVALENT |
      FTMS_FLAGS.ELAPSED_TIME |
      FTMS_FLAGS.REMAINING_TIME;

    const buf = new ArrayBuffer(32);
    const dv = new DataView(buf);
    let offset = 0;
    dv.setUint16(offset, flags, true); offset += 2;
    dv.setUint8(offset, 52); offset += 1; // strokeRate = 26.0
    dv.setUint16(offset, 300, true); offset += 2; // strokeCount
    dv.setUint8(offset, 48); offset += 1; // avgStrokeRate = 24.0
    // uint24 totalDistance = 5000 (0x001388)
    dv.setUint8(offset, 0x88);
    dv.setUint8(offset + 1, 0x13);
    dv.setUint8(offset + 2, 0x00);
    offset += 3;
    dv.setUint16(offset, 120, true); offset += 2; // instPace
    dv.setUint16(offset, 125, true); offset += 2; // avgPace
    dv.setInt16(offset, 200, true); offset += 2; // instPower
    dv.setInt16(offset, -5, true); offset += 2; // avgPower (signed check)
    dv.setInt16(offset, -2, true); offset += 2; // resistanceLevel (signed check)
    dv.setUint16(offset, 180, true); offset += 2; // totalEnergy
    dv.setUint16(offset, 600, true); offset += 2; // energyPerHour
    dv.setUint8(offset, 10); offset += 1; // energyPerMinute
    dv.setUint8(offset, 152); offset += 1; // heartRateBpm
    dv.setUint8(offset, 85); offset += 1; // metabolicEquivalent -> 8.5
    dv.setUint16(offset, 900, true); offset += 2; // elapsedTime
    dv.setUint16(offset, 300, true); offset += 2; // remainingTime

    expect(offset).toBe(30);

    const view = new DataView(buf, 0, offset);
    const result = parseRowerData(view);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data).toMatchObject({
      flags: 0x1ffe,
      strokeRateSpm: 26,
      strokeCount: 300,
      averageStrokeRateSpm: 24,
      totalDistanceMeters: 5000,
      instantaneousPaceSec: 120,
      averagePaceSec: 125,
      instantaneousPowerWatts: 200,
      averagePowerWatts: -5,
      resistanceLevel: -2,
      expendedEnergy: {
        totalKcal: 180,
        perHourKcal: 600,
        perMinuteKcal: 10,
      },
      heartRateBpm: 152,
      metabolicEquivalent: 8.5,
      elapsedTimeSec: 900,
      remainingTimeSec: 300,
    });
  });

  it('respects non-zero DataView byteOffset', () => {
    const raw = new Uint8Array([
      0xde, 0xad, 0xbe, 0xef, // 4-byte prefix outside view
      0x00, 0x00,             // flags = 0x0000
      40,                     // 20.0 SPM
      0x0a, 0x00,             // 10 strokes
      0x99,                   // trailing byte outside view
    ]);
    const view = new DataView(raw.buffer, 4, 5);
    const result = parseRowerData(view);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.strokeRateSpm).toBe(20);
    expect(result.data.strokeCount).toBe(10);
    expect(result.data.rawHex).toBe('00 00 28 0A 00');
  });

  it('returns error without throwing on truncated packets', () => {
    // 0 bytes
    const empty = parseRowerData(toDataView([]));
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.rawHex).toBe('');
      expect(empty.error).toMatch(/flags/i);
    }

    // 1 byte
    const oneByte = parseRowerData(toDataView([0x00]));
    expect(oneByte.ok).toBe(false);

    // Bit 0 = 0 requires 3 bytes (stroke rate + stroke count), only 2 bytes provided
    const missingStrokeCount = parseRowerData(toDataView([0x00, 0x00, 40, 0x01]));
    expect(missingStrokeCount.ok).toBe(false);

    // Bit 2 (Total Distance, uint24) with Bit 0 = 1, only 2 trailing bytes
    const shortDistance = parseRowerData(toDataView([0x05, 0x00, 0x10, 0x20]));
    expect(shortDistance.ok).toBe(false);

    // Bit 8 (Expended Energy, 5 bytes) with Bit 0 = 1, only 4 trailing bytes
    const shortEnergy = parseRowerData(toDataView([0x01, 0x01, 0x01, 0x02, 0x03, 0x04]));
    expect(shortEnergy.ok).toBe(false);
  });

  it('decodes captured Pooboo Dual Scull packet 00 0B 00 10 00 03 00 00 00 00 00 27 00', () => {
    const view = toDataView([
      0x00, 0x0b, // flags = 0x0B00 (Bit 0=0, Bit 8=Energy, Bit 9=HR, Bit 11=Elapsed)
      0x00,       // strokeRate = 0.0 SPM
      0x10, 0x00, // strokeCount = 16
      0x03, 0x00, // totalEnergy = 3 kcal
      0x00, 0x00, // energyPerHour = 0 kcal
      0x00,       // energyPerMinute = 0 kcal
      0x00,       // heartRateBpm = 0
      0x27, 0x00, // elapsedTimeSec = 39 s
    ]);

    const result = parseRowerData(view);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.flags).toBe(0x0b00);
    expect(result.data.strokeRateSpm).toBe(0);
    expect(result.data.strokeCount).toBe(16);
    expect(result.data.expendedEnergy).toEqual({
      totalKcal: 3,
      perHourKcal: 0,
      perMinuteKcal: 0,
    });
    expect(result.data.heartRateBpm).toBe(0);
    expect(result.data.elapsedTimeSec).toBe(39);
    expect(result.data.totalDistanceMeters).toBeUndefined();
    expect(result.data.instantaneousPaceSec).toBeUndefined();
    expect(result.data.instantaneousPowerWatts).toBeUndefined();
  });
});

describe('RowerDataMerger', () => {
  it('merges alternating Bit 0 = 1 (Distance/Pace/Power) and Bit 0 = 0 (SPM/Strokes/Energy/Elapsed) packets', () => {
    const merger = new RowerDataMerger({ staleTimeoutMs: 3_000 });

    // Packet A: Bit 0 = 1 | Distance (Bit 2) | Pace (Bit 3) | Power (Bit 5) -> flags = 0x002D
    const packetA = parseRowerData(
      toDataView([
        0x2d, 0x00,
        0xf4, 0x01, 0x00, // distance = 500 m
        0x78, 0x00,       // pace = 120 s/500m
        0xcb, 0x00,       // power = 203 W
      ]),
    );
    expect(packetA.ok).toBe(true);
    if (!packetA.ok) return;

    const mergedA = merger.merge(packetA.data, 1_000);
    expect(mergedA.totalDistanceMeters).toBe(500);
    expect(mergedA.instantaneousPaceSec).toBe(120);
    expect(mergedA.instantaneousPowerWatts).toBe(203);

    // Packet B: Pooboo 0x0B00 (SPM=25, strokes=16, energy=3, hr=0, elapsed=39s)
    const packetB = parseRowerData(
      toDataView([
        0x00, 0x0b,
        50,         // 25.0 SPM
        0x10, 0x00, // 16 strokes
        0x03, 0x00, 0x00, 0x00, 0x00,
        0x00,
        0x27, 0x00,
      ]),
    );
    expect(packetB.ok).toBe(true);
    if (!packetB.ok) return;

    const mergedB = merger.merge(packetB.data, 1_250);
    expect(mergedB.flags).toBe(0x0b00);
    expect(mergedB.strokeRateSpm).toBe(25);
    expect(mergedB.strokeCount).toBe(16);
    expect(mergedB.elapsedTimeSec).toBe(39);
    // Preserved from Packet A!
    expect(mergedB.totalDistanceMeters).toBe(500);
    expect(mergedB.instantaneousPaceSec).toBe(120);
    expect(mergedB.instantaneousPowerWatts).toBe(203);
  });

  it('overwrites prior non-zero values immediately when a packet explicitly reports 0', () => {
    const merger = new RowerDataMerger();
    merger.merge(
      {
        flags: 0x002d,
        rawHex: '2D 00',
        totalDistanceMeters: 200,
        instantaneousPaceSec: 120,
        instantaneousPowerWatts: 203,
      },
      1_000,
    );

    const stopped = merger.merge(
      {
        flags: 0x002d,
        rawHex: '2D 00',
        totalDistanceMeters: 200,
        instantaneousPaceSec: 0,
        instantaneousPowerWatts: 0,
      },
      1_500,
    );

    expect(stopped.instantaneousPaceSec).toBe(0);
    expect(stopped.instantaneousPowerWatts).toBe(0);
  });

  it('expires stale instantaneous fields after staleTimeoutMs while keeping cumulative counters', () => {
    const merger = new RowerDataMerger({ staleTimeoutMs: 3_000 });

    merger.merge(
      {
        flags: 0x002d,
        rawHex: '2D 00',
        totalDistanceMeters: 500,
        instantaneousPaceSec: 120,
        instantaneousPowerWatts: 203,
      },
      1_000,
    );

    // At t=4001 (> 3000ms since Packet A), Packet B arrives without pace/power
    const merged = merger.merge(
      {
        flags: 0x0b00,
        rawHex: '00 0B',
        strokeRateSpm: 24,
        strokeCount: 20,
      },
      4_001,
    );

    expect(merged.strokeRateSpm).toBe(24);
    expect(merged.strokeCount).toBe(20);
    expect(merged.totalDistanceMeters).toBe(500);
    expect(merged.instantaneousPaceSec).toBeUndefined();
    expect(merged.instantaneousPowerWatts).toBeUndefined();
  });

  it('clears all cached fields on reset()', () => {
    const merger = new RowerDataMerger();
    merger.merge(
      {
        flags: 0x002d,
        rawHex: '2D 00',
        totalDistanceMeters: 500,
        instantaneousPaceSec: 120,
        instantaneousPowerWatts: 203,
      },
      1_000,
    );

    merger.reset();

    const afterReset = merger.merge(
      {
        flags: 0x0b00,
        rawHex: '00 0B',
        strokeRateSpm: 22,
        strokeCount: 1,
      },
      1_500,
    );

    expect(afterReset.totalDistanceMeters).toBeUndefined();
    expect(afterReset.instantaneousPaceSec).toBeUndefined();
    expect(afterReset.instantaneousPowerWatts).toBeUndefined();
    expect(afterReset.strokeRateSpm).toBe(22);
  });
});
