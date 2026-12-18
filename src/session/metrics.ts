export const MIN_VALID_PACE_SEC = 60;
export const MAX_VALID_PACE_SEC = 600;

export type PowerSource = 'native' | 'derived' | 'none';

export interface PowerReading {
  watts: number | null;
  source: PowerSource;
}

function isValidPace(paceSecondsPer500m: number | null | undefined): paceSecondsPer500m is number {
  return (
    typeof paceSecondsPer500m === 'number' &&
    Number.isFinite(paceSecondsPer500m) &&
    paceSecondsPer500m >= MIN_VALID_PACE_SEC &&
    paceSecondsPer500m <= MAX_VALID_PACE_SEC
  );
}

/**
 * Derives rowing power in Watts from a 500m split using the Concept2 power curve:
 * watts = 2.80 / (splitSeconds / 500)^3.
 */
export function computeDerivedWatts(paceSecondsPer500m: number): number | null {
  if (!isValidPace(paceSecondsPer500m)) {
    return null;
  }
  return Math.round(2.8 / Math.pow(paceSecondsPer500m / 500, 3));
}

/**
 * Resolves display power from native FTMS power (> 0 W) when present,
 * falling back to Concept2 split-derived power otherwise.
 */
export function resolvePower(
  nativePowerWatts: number | null | undefined,
  paceSecondsPer500m: number | null | undefined,
): PowerReading {
  if (typeof nativePowerWatts === 'number' && Number.isFinite(nativePowerWatts) && nativePowerWatts > 0) {
    return { watts: Math.round(nativePowerWatts), source: 'native' };
  }

  if (isValidPace(paceSecondsPer500m)) {
    const derived = computeDerivedWatts(paceSecondsPer500m);
    if (derived !== null) {
      return { watts: derived, source: 'derived' };
    }
  }

  return { watts: null, source: 'none' };
}

/** Formats a 500m split in seconds as M:SS, or "--:--" when invalid/missing. */
export function formatSplit(paceSeconds: number | null | undefined): string {
  if (!isValidPace(paceSeconds)) {
    return '--:--';
  }
  const totalSeconds = Math.round(paceSeconds);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Formats elapsed duration in seconds as MM:SS or H:MM:SS. */
export function formatDuration(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return '00:00';
  }
  const wholeSeconds = Math.floor(seconds);
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const secs = wholeSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** Formats stroke rate (SPM) as a rounded integer string, or "--" when inactive. */
export function formatSpm(spm: number | null | undefined): string {
  if (typeof spm !== 'number' || !Number.isFinite(spm) || spm <= 0) {
    return '--';
  }
  return String(Math.round(spm));
}

/** Formats distance in whole meters with grouping separators. */
export function formatDistance(meters: number | null | undefined): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters <= 0) {
    return '0';
  }
  return Math.round(meters).toLocaleString('en-US');
}

/** Formats a PowerReading, prefixing derived values with "~". */
export function formatWatts(power: PowerReading): string {
  if (power.watts === null) {
    return '--';
  }
  return power.source === 'derived' ? `~${power.watts}` : String(power.watts);
}

/** Computes average 500m split in seconds from total distance and active duration. */
export function computeAverageSplitSec(
  totalDistanceMeters: number,
  activeDurationSec: number,
): number | null {
  if (
    !Number.isFinite(totalDistanceMeters) ||
    !Number.isFinite(activeDurationSec) ||
    totalDistanceMeters <= 0 ||
    activeDurationSec <= 0
  ) {
    return null;
  }
  return (activeDurationSec / totalDistanceMeters) * 500;
}
