import { describe, expect, it } from 'vitest';
import { RowerDataMerger, type RowerData } from '../src/ble/ftms-parser';
import { SessionRecorder } from '../src/session/recorder';

function makePacket(overrides: Partial<RowerData> = {}): RowerData {
  return {
    flags: 0x082c,
    rawHex: '2C 08',
    strokeRateSpm: 0,
    strokeCount: 0,
    totalDistanceMeters: 0,
    instantaneousPaceSec: 0,
    instantaneousPowerWatts: 0,
    ...overrides,
  };
}

describe('SessionRecorder', () => {
  it('stays in ready on idle packets and auto-starts on first active stroke without counting prior console distance', () => {
    const recorder = new SessionRecorder({ distanceMode: 'raw' });
    expect(recorder.getSnapshot().state).toBe('disconnected');

    recorder.onConnect();
    expect(recorder.getSnapshot().state).toBe('ready');

    // Idle packets while connected do not start recording
    recorder.onTelemetry(makePacket({ strokeRateSpm: 0, strokeCount: 5, totalDistanceMeters: 500 }), 1_000);
    expect(recorder.getSnapshot().state).toBe('ready');
    expect(recorder.getSnapshot().totalDistanceMeters).toBe(0);

    // First active stroke anchors baseline at 500m and starts at 0m session distance
    recorder.onTelemetry(
      makePacket({
        strokeRateSpm: 24,
        strokeCount: 6,
        totalDistanceMeters: 500,
        instantaneousPaceSec: 120,
        instantaneousPowerWatts: 203,
      }),
      2_000,
    );
    expect(recorder.getSnapshot().state).toBe('recording');
    expect(recorder.getSnapshot().totalDistanceMeters).toBe(0);

    recorder.onTelemetry(
      makePacket({
        strokeRateSpm: 24,
        strokeCount: 7,
        totalDistanceMeters: 510,
        instantaneousPaceSec: 120,
        instantaneousPowerWatts: 203,
      }),
      4_000,
    );
    const snap = recorder.getSnapshot();
    expect(snap.totalDistanceMeters).toBe(10);
    expect(snap.totalStrokes).toBe(1);
    expect(snap.activeDurationSec).toBe(2);
  });

  it('supports manual start mode when autoStart is disabled', () => {
    const recorder = new SessionRecorder({ autoStart: false });
    recorder.onConnect();

    recorder.onTelemetry(
      makePacket({ strokeRateSpm: 26, strokeCount: 10, totalDistanceMeters: 200 }),
      1_000,
    );
    expect(recorder.getSnapshot().state).toBe('ready');

    recorder.startManual(2_000);
    expect(recorder.getSnapshot().state).toBe('recording');

    recorder.onTelemetry(
      makePacket({ strokeRateSpm: 26, strokeCount: 12, totalDistanceMeters: 220 }),
      5_000,
    );
    expect(recorder.getSnapshot().totalDistanceMeters).toBe(20);
    expect(recorder.getSnapshot().totalStrokes).toBe(2);
    expect(recorder.getSnapshot().activeDurationSec).toBe(3);
  });

  it('auto-pauses after 5 seconds of inactivity and auto-resumes on next stroke without counting paused time', () => {
    const recorder = new SessionRecorder({ inactivityTimeoutMs: 5_000, distanceMode: 'raw' });
    recorder.onConnect();

    // Start at t=1000
    recorder.onTelemetry(
      makePacket({ strokeRateSpm: 24, strokeCount: 1, totalDistanceMeters: 10, instantaneousPaceSec: 120 }),
      1_000,
    );
    // Active at t=4000
    recorder.onTelemetry(
      makePacket({ strokeRateSpm: 24, strokeCount: 2, totalDistanceMeters: 25, instantaneousPaceSec: 120 }),
      4_000,
    );
    expect(recorder.getSnapshot().activeDurationSec).toBe(3);

    // Idle at t=4500 -> still recording (< 5000ms since last active at 4000)
    recorder.onTelemetry(makePacket({ strokeRateSpm: 0, strokeCount: 2, totalDistanceMeters: 25 }), 4_500);
    expect(recorder.getSnapshot().state).toBe('recording');

    // Tick at t=9000 -> 5000ms since last active (4000) -> auto-pause
    recorder.tick(9_000);
    expect(recorder.getSnapshot().state).toBe('paused');
    const pausedDuration = recorder.getSnapshot().activeDurationSec;
    expect(pausedDuration).toBe(8);

    // Wait 20 seconds while paused, then resume with an active stroke at t=29000
    recorder.onTelemetry(
      makePacket({ strokeRateSpm: 25, strokeCount: 3, totalDistanceMeters: 35, instantaneousPaceSec: 118 }),
      29_000,
    );
    expect(recorder.getSnapshot().state).toBe('recording');
    expect(recorder.getSnapshot().activeDurationSec).toBe(pausedDuration);
    expect(recorder.getSnapshot().totalDistanceMeters).toBe(25);

    recorder.onTelemetry(
      makePacket({ strokeRateSpm: 25, strokeCount: 4, totalDistanceMeters: 45, instantaneousPaceSec: 118 }),
      31_000,
    );
    expect(recorder.getSnapshot().activeDurationSec).toBe(pausedDuration + 2);
    expect(recorder.getSnapshot().totalDistanceMeters).toBe(35);
  });

  it('does not auto-resume from manual pause until resume() is called', () => {
    const recorder = new SessionRecorder();
    recorder.onConnect();

    recorder.onTelemetry(makePacket({ strokeRateSpm: 24, strokeCount: 1, totalDistanceMeters: 0 }), 1_000);
    recorder.onTelemetry(makePacket({ strokeRateSpm: 24, strokeCount: 2, totalDistanceMeters: 10 }), 3_000);

    recorder.pauseManual(4_000);
    expect(recorder.getSnapshot().state).toBe('paused');

    // Stray strokes during manual pause do not auto-resume
    recorder.onTelemetry(makePacket({ strokeRateSpm: 24, strokeCount: 3, totalDistanceMeters: 20 }), 6_000);
    expect(recorder.getSnapshot().state).toBe('paused');

    recorder.resume(8_000);
    expect(recorder.getSnapshot().state).toBe('recording');
    recorder.onTelemetry(makePacket({ strokeRateSpm: 24, strokeCount: 4, totalDistanceMeters: 30 }), 10_000);
    expect(recorder.getSnapshot().activeDurationSec).toBe(5); // (4000-1000) + (10000-8000) = 5s
  });

  it('accumulates positive distance and stroke deltas across rower console resets', () => {
    const recorder = new SessionRecorder({ distanceMode: 'raw' });
    recorder.onConnect();

    const frames: Array<[number, number, number]> = [
      // [timeMs, rawDistance, rawStrokes]
      [1_000, 100, 10],
      [2_000, 120, 11],
      [3_000, 150, 13],
      [4_000, 0, 0],     // Console reset!
      [5_000, 25, 2],
      [6_000, 60, 5],
    ];

    for (const [t, dist, strokes] of frames) {
      recorder.onTelemetry(
        makePacket({
          strokeRateSpm: 24,
          strokeCount: strokes,
          totalDistanceMeters: dist,
          instantaneousPaceSec: 120,
        }),
        t,
      );
    }

    const snap = recorder.getSnapshot();
    // 20 + 30 + 0 + 25 + 35 = 110m
    expect(snap.totalDistanceMeters).toBe(110);
    // 1 + 2 + 0 + 2 + 3 = 8 strokes
    expect(snap.totalStrokes).toBe(8);
  });

  it('preserves session across BLE disconnect and reconnect with counter reset', () => {
    const recorder = new SessionRecorder();
    recorder.onConnect();

    recorder.onTelemetry(makePacket({ strokeRateSpm: 24, strokeCount: 1, totalDistanceMeters: 100 }), 1_000);
    recorder.onTelemetry(makePacket({ strokeRateSpm: 24, strokeCount: 3, totalDistanceMeters: 125 }), 4_000);
    expect(recorder.getSnapshot().totalDistanceMeters).toBe(25);

    recorder.onDisconnect(5_000);
    expect(recorder.getSnapshot().state).toBe('paused');
    expect(recorder.getSnapshot().activeDurationSec).toBe(4);
    expect(recorder.getSnapshot().totalDistanceMeters).toBe(25);

    // Reconnect; rower counter might have reset to 0 or jumped to 500
    recorder.onConnect();
    expect(recorder.getSnapshot().state).toBe('paused');

    // First packet after reconnect anchors new raw baseline to 500 without adding 375m phantom jump
    recorder.onTelemetry(makePacket({ strokeRateSpm: 26, strokeCount: 1, totalDistanceMeters: 500 }), 10_000);
    expect(recorder.getSnapshot().state).toBe('recording');
    expect(recorder.getSnapshot().totalDistanceMeters).toBe(25);

    recorder.onTelemetry(makePacket({ strokeRateSpm: 26, strokeCount: 2, totalDistanceMeters: 515 }), 12_000);
    expect(recorder.getSnapshot().totalDistanceMeters).toBe(40);
    expect(recorder.getSnapshot().activeDurationSec).toBe(6);
  });

  it('downsamples telemetry to ~1 Hz samples and produces accurate finish summary', () => {
    const recorder = new SessionRecorder({ distanceMode: 'raw' });
    recorder.onConnect();

    // Send packets every 250ms from t=1000 to t=4000 (3 seconds active)
    for (let t = 1_000; t <= 4_000; t += 250) {
      const elapsed = (t - 1_000) / 1000;
      recorder.onTelemetry(
        makePacket({
          strokeRateSpm: 24,
          strokeCount: Math.floor(elapsed),
          totalDistanceMeters: Math.round(elapsed * 5), // 5 m/s -> 15m in 3s
          instantaneousPaceSec: 120,
          instantaneousPowerWatts: 0, // test derived watts fallback
        }),
        t,
      );
    }

    const session = recorder.finish(4_000);
    expect(recorder.getSnapshot().state).toBe('finished');
    expect(session.id).toBeTruthy();
    expect(session.startedAt).toBe(1_000);
    expect(session.endedAt).toBe(4_000);
    expect(session.activeDurationSec).toBe(3);
    expect(session.totalDistanceMeters).toBe(15);
    expect(session.totalStrokes).toBe(3);
    expect(session.avgSpm).toBe(24);
    expect(session.avgWatts).toBe(203);
    expect(session.avgSplitSec).toBe(100); // 3s / 15m * 500 = 100s
    expect(session.note).toBe('');
    // Samples recorded at ~1 Hz (t=0, 1, 2, 3 -> 4 samples)
    expect(session.samples.length).toBe(4);
    expect(session.samples[0]).toMatchObject({
      t: 0,
      spm: 24,
      splitSec: 120,
      watts: 203,
      powerSource: 'derived',
      distanceM: 0,
    });
    expect(session.samples[3]?.t).toBe(3);
    expect(session.samples[3]?.distanceM).toBe(15);
  });

  it('resets cleanly on discard', () => {
    const recorder = new SessionRecorder();
    recorder.onConnect();
    recorder.onTelemetry(makePacket({ strokeRateSpm: 24, strokeCount: 1, totalDistanceMeters: 10 }), 1_000);
    recorder.onTelemetry(makePacket({ strokeRateSpm: 24, strokeCount: 2, totalDistanceMeters: 25 }), 3_000);

    recorder.reset(true);
    expect(recorder.getSnapshot()).toMatchObject({
      state: 'ready',
      activeDurationSec: 0,
      totalDistanceMeters: 0,
      totalStrokes: 0,
    });

    recorder.reset(false);
    expect(recorder.getSnapshot().state).toBe('disconnected');
  });

  it('records complete 1 Hz samples without double counting when alternating multipart packets pass through RowerDataMerger', () => {
    const merger = new RowerDataMerger();
    const recorder = new SessionRecorder({ inactivityTimeoutMs: 5_000, distanceMode: 'raw' });
    recorder.onConnect();

    const emit = (raw: RowerData, nowMs: number): void => {
      recorder.onTelemetry(merger.merge(raw, nowMs), nowMs);
    };

    // t=1000 Packet A (Bit 0=1): dist=100, pace=120, power=203
    emit({ flags: 0x002d, rawHex: '2D 00', totalDistanceMeters: 100, instantaneousPaceSec: 120, instantaneousPowerWatts: 203 }, 1_000);
    // t=1200 Packet B (0x0B00): spm=24, strokes=10 -> triggers auto-start
    emit({ flags: 0x0b00, rawHex: '00 0B', strokeRateSpm: 24, strokeCount: 10, elapsedTimeSec: 10 }, 1_200);

    // t=2000 Packet A: dist=105 (+5m)
    emit({ flags: 0x002d, rawHex: '2D 00', totalDistanceMeters: 105, instantaneousPaceSec: 120, instantaneousPowerWatts: 203 }, 2_000);
    // t=2200 Packet B: spm=24, strokes=11 (+1 stroke)
    emit({ flags: 0x0b00, rawHex: '00 0B', strokeRateSpm: 24, strokeCount: 11, elapsedTimeSec: 11 }, 2_200);

    // t=3200 Packet A: dist=110 (+5m)
    emit({ flags: 0x002d, rawHex: '2D 00', totalDistanceMeters: 110, instantaneousPaceSec: 118, instantaneousPowerWatts: 213 }, 3_200);
    // t=3400 Packet B: spm=26, strokes=12 (+1 stroke)
    emit({ flags: 0x0b00, rawHex: '00 0B', strokeRateSpm: 26, strokeCount: 12, elapsedTimeSec: 12 }, 3_400);

    const session = recorder.finish(3_400);
    expect(session.totalDistanceMeters).toBe(10);
    expect(session.totalStrokes).toBe(2);
    expect(session.samples).toHaveLength(3);
    for (const sample of session.samples) {
      expect(sample.spm).not.toBeNull();
      expect(sample.splitSec).not.toBeNull();
      expect(sample.watts).not.toBeNull();
    }

    // Verify 5s auto-pause still works when both halves report 0
    const merger2 = new RowerDataMerger();
    const rec2 = new SessionRecorder({ inactivityTimeoutMs: 5_000 });
    rec2.onConnect();
    rec2.onTelemetry(merger2.merge({ flags: 0x0b00, rawHex: '00 0B', strokeRateSpm: 24, strokeCount: 1 }, 1_000), 1_000);
    expect(rec2.getSnapshot().state).toBe('recording');
    rec2.onTelemetry(merger2.merge({ flags: 0x0b00, rawHex: '00 0B', strokeRateSpm: 0, strokeCount: 1 }, 6_000), 6_000);
    expect(rec2.getSnapshot().state).toBe('paused');
  });

  it('integrates distance from 500m pace by default, ignoring coarse 10m Pooboo jumps and paused gaps', () => {
    const recorder = new SessionRecorder({ inactivityTimeoutMs: 5_000 });
    recorder.onConnect();

    // Steady 160s/500m (2:40/500m = 3.125 m/s) for 32 seconds = 100m,
    // even though the raw counter only jumps to 70m.
    for (let sec = 0; sec <= 32; sec += 1) {
      recorder.onTelemetry(
        makePacket({
          strokeRateSpm: 30,
          strokeCount: Math.floor(sec * 0.5),
          totalDistanceMeters: Math.floor(sec / 5) * 10, // coarse 60-70m
          instantaneousPaceSec: 160,
          instantaneousPowerWatts: 47,
        }),
        1_000 + sec * 1_000,
      );
    }

    expect(recorder.getSnapshot().totalDistanceMeters).toBe(100);

    // Pause for 30s and resume: paused time must NOT add phantom distance
    recorder.pauseManual(33_000);
    recorder.onTelemetry(
      makePacket({
        strokeRateSpm: 30,
        strokeCount: 17,
        totalDistanceMeters: 70,
        instantaneousPaceSec: 160,
        instantaneousPowerWatts: 47,
      }),
      64_000,
    );
    recorder.resume(64_000);
    recorder.onTelemetry(
      makePacket({
        strokeRateSpm: 30,
        strokeCount: 18,
        totalDistanceMeters: 70,
        instantaneousPaceSec: 160,
        instantaneousPowerWatts: 47,
      }),
      66_000,
    );

    // +2s at 3.125 m/s = +6.25m -> 106m total
    const session = recorder.finish(66_000);
    expect(session.totalDistanceMeters).toBe(106);
    expect(session.avgSplitSec).toBeCloseTo(160.4, 0);
  });

  it('integrates multipart packets smoothly through RowerDataMerger without double counting', () => {
    const merger = new RowerDataMerger();
    const recorder = new SessionRecorder({ inactivityTimeoutMs: 5_000 });
    recorder.onConnect();

    const emit = (raw: RowerData, nowMs: number): void => {
      recorder.onTelemetry(merger.merge(raw, nowMs), nowMs);
    };

    // Start at t=1000 with alternating 250ms packets at steady 125s/500m (4.0 m/s)
    emit({ flags: 0x002d, rawHex: '2D 00', totalDistanceMeters: 0, instantaneousPaceSec: 125, instantaneousPowerWatts: 32 }, 1_000);
    emit({ flags: 0x0b00, rawHex: '00 0B', strokeRateSpm: 22, strokeCount: 1, elapsedTimeSec: 1 }, 1_000);

    for (let t = 1_500; t <= 11_000; t += 500) {
      if ((t / 500) % 2 === 1) {
        emit({ flags: 0x002d, rawHex: '2D 00', totalDistanceMeters: 0, instantaneousPaceSec: 125, instantaneousPowerWatts: 32 }, t);
      } else {
        emit({ flags: 0x0b00, rawHex: '00 0B', strokeRateSpm: 22, strokeCount: Math.floor(t / 2_500), elapsedTimeSec: Math.floor(t / 1_000) }, t);
      }
    }

    // 10 active seconds at 4.0 m/s = 40m
    expect(recorder.getSnapshot().totalDistanceMeters).toBe(40);
  });
});
