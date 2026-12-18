import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RowerData } from '../src/ble/ftms-parser';
import { parseRowerData } from '../src/ble/ftms-parser';
import { encodeRowerDataPacket, MockRower } from '../src/ble/mock-rower';

afterEach(() => {
  vi.useRealTimers();
});

describe('encodeRowerDataPacket', () => {
  it('round-trips through parseRowerData with native power and uint24 distance', () => {
    const view = encodeRowerDataPacket({
      strokeRateSpm: 26.5,
      strokeCount: 412,
      totalDistanceMeters: 71_234,
      instantaneousPaceSec: 118,
      instantaneousPowerWatts: 215,
      elapsedTimeSec: 640,
    });

    const result = parseRowerData(view);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.strokeRateSpm).toBe(26.5);
    expect(result.data.strokeCount).toBe(412);
    expect(result.data.totalDistanceMeters).toBe(71_234);
    expect(result.data.instantaneousPaceSec).toBe(118);
    expect(result.data.instantaneousPowerWatts).toBe(215);
    expect(result.data.elapsedTimeSec).toBe(640);
  });

  it('omits instantaneous power when undefined', () => {
    const view = encodeRowerDataPacket({
      strokeRateSpm: 24,
      strokeCount: 100,
      totalDistanceMeters: 1200,
      instantaneousPaceSec: 120,
      elapsedTimeSec: 300,
    });

    const result = parseRowerData(view);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.instantaneousPowerWatts).toBeUndefined();
    expect(result.data.instantaneousPaceSec).toBe(120);
  });
});

describe('MockRower', () => {
  it('emits connected status, parsed frames including pause phase, and stops on disconnect', async () => {
    vi.useFakeTimers();

    const statuses: string[] = [];
    const readings: RowerData[] = [];

    const mock = new MockRower(
      {
        onStatusChange: (status) => statuses.push(status),
        onReading: (reading) => readings.push(reading),
      },
      { intervalMs: 1_000, includeNativePower: true },
    );

    await mock.connect();
    expect(statuses).toEqual(['connected']);
    expect(mock.getStatus()).toBe('connected');
    expect(mock.getDeviceName()).toBe('Mock Pooboo Rower');
    expect(readings.length).toBe(1);
    expect(readings[0]?.strokeRateSpm).toBe(20);

    // Advance 30 seconds -> enters demo pause phase (25-34s) where spm === 0
    await vi.advanceTimersByTimeAsync(30_000);
    expect(readings.length).toBe(31);
    const pauseSample = readings[27]; // t=27s is inside 25-34s pause
    expect(pauseSample?.strokeRateSpm).toBe(0);
    expect(readings[readings.length - 1]?.totalDistanceMeters).toBeGreaterThan(0);

    // Disconnect stops further emissions
    const countBeforeDisconnect = readings.length;
    await mock.disconnect();
    expect(mock.getStatus()).toBe('disconnected');
    expect(mock.getDeviceName()).toBeNull();
    expect(statuses[statuses.length - 1]).toBe('disconnected');

    await vi.advanceTimersByTimeAsync(5_000);
    expect(readings.length).toBe(countBeforeDisconnect);
  });
});
