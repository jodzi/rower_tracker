import { describe, expect, it } from 'vitest';
import {
  computeAverageSplitSec,
  computeDerivedWatts,
  formatDistance,
  formatDuration,
  formatSplit,
  formatSpm,
  formatWatts,
  MAX_VALID_PACE_SEC,
  MIN_VALID_PACE_SEC,
  resolvePower,
} from '../src/session/metrics';

describe('computeDerivedWatts', () => {
  it('computes Concept2 watts from valid 500m split seconds', () => {
    expect(computeDerivedWatts(120)).toBe(203); // 2:00/500m -> 2.8 / (0.24)^3 = 202.54 -> 203
    expect(computeDerivedWatts(150)).toBe(104); // 2:30/500m -> 2.8 / (0.3)^3 = 103.70 -> 104
    expect(computeDerivedWatts(100)).toBe(350); // 1:40/500m -> 2.8 / (0.2)^3 = 350
  });

  it('accepts boundary pace values and rejects out-of-range or non-finite inputs', () => {
    expect(computeDerivedWatts(MIN_VALID_PACE_SEC)).toBe(Math.round(2.8 / Math.pow(60 / 500, 3)));
    expect(computeDerivedWatts(MAX_VALID_PACE_SEC)).toBe(Math.round(2.8 / Math.pow(600 / 500, 3)));

    expect(computeDerivedWatts(59)).toBeNull();
    expect(computeDerivedWatts(601)).toBeNull();
    expect(computeDerivedWatts(0)).toBeNull();
    expect(computeDerivedWatts(-10)).toBeNull();
    expect(computeDerivedWatts(Number.NaN)).toBeNull();
    expect(computeDerivedWatts(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('resolvePower', () => {
  it('uses native FTMS power when present and > 0', () => {
    expect(resolvePower(215.4, 120)).toEqual({ watts: 215, source: 'native' });
  });

  it('falls back to derived watts when native power is absent, zero, or negative', () => {
    expect(resolvePower(undefined, 120)).toEqual({ watts: 203, source: 'derived' });
    expect(resolvePower(0, 120)).toEqual({ watts: 203, source: 'derived' });
    expect(resolvePower(-5, 150)).toEqual({ watts: 104, source: 'derived' });
  });

  it('returns none when neither native power nor valid pace is available', () => {
    expect(resolvePower(undefined, undefined)).toEqual({ watts: null, source: 'none' });
    expect(resolvePower(0, 0)).toEqual({ watts: null, source: 'none' });
    expect(resolvePower(null, 650)).toEqual({ watts: null, source: 'none' });
  });
});

describe('formatting helpers', () => {
  it('formats 500m splits and handles rounding rollover cleanly', () => {
    expect(formatSplit(125)).toBe('2:05');
    expect(formatSplit(60)).toBe('1:00');
    expect(formatSplit(119.6)).toBe('2:00');
    expect(formatSplit(null)).toBe('--:--');
    expect(formatSplit(undefined)).toBe('--:--');
    expect(formatSplit(0)).toBe('--:--');
    expect(formatSplit(-5)).toBe('--:--');
    expect(formatSplit(601)).toBe('--:--');
    expect(formatSplit(Number.NaN)).toBe('--:--');
  });

  it('formats durations in MM:SS and H:MM:SS', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(65)).toBe('01:05');
    expect(formatDuration(3599)).toBe('59:59');
    expect(formatDuration(3665)).toBe('1:01:05');
    expect(formatDuration(-1)).toBe('00:00');
    expect(formatDuration(null)).toBe('00:00');
    expect(formatDuration(undefined)).toBe('00:00');
  });

  it('formats stroke rate (SPM)', () => {
    expect(formatSpm(24)).toBe('24');
    expect(formatSpm(24.5)).toBe('25');
    expect(formatSpm(0)).toBe('--');
    expect(formatSpm(null)).toBe('--');
    expect(formatSpm(undefined)).toBe('--');
  });

  it('formats distances with grouping separators', () => {
    expect(formatDistance(0)).toBe('0');
    expect(formatDistance(5250)).toBe('5,250');
    expect(formatDistance(-10)).toBe('0');
    expect(formatDistance(null)).toBe('0');
    expect(formatDistance(undefined)).toBe('0');
  });

  it('formats native vs derived vs missing watts', () => {
    expect(formatWatts({ watts: 215, source: 'native' })).toBe('215');
    expect(formatWatts({ watts: 203, source: 'derived' })).toBe('~203');
    expect(formatWatts({ watts: null, source: 'none' })).toBe('--');
  });
});

describe('computeAverageSplitSec', () => {
  it('computes average 500m split from distance and active duration', () => {
    expect(computeAverageSplitSec(2000, 480)).toBe(120);
    expect(computeAverageSplitSec(0, 480)).toBeNull();
    expect(computeAverageSplitSec(2000, 0)).toBeNull();
    expect(computeAverageSplitSec(-100, 100)).toBeNull();
  });
});
