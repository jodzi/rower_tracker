import { formatSplit } from '../session/metrics';
import type { WorkoutSession } from '../session/recorder';

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const NEEDS_QUOTING_RE = /[",\r\n]/;

/**
 * Formats and escapes a single CSV cell per RFC-4180 while neutralizing
 * spreadsheet formula injection (=, +, -, @, \t, \r).
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return '';
  }

  let text = String(value);
  if (FORMULA_PREFIX_RE.test(text)) {
    text = `'${text}`;
  }

  if (NEEDS_QUOTING_RE.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function toCsvRow(cells: Array<string | number | null | undefined>): string {
  return cells.map((cell) => escapeCsvCell(cell)).join(',');
}

/** Serializes a single workout session's 1 Hz samples (or summary row if empty) to CSV. */
export function serializeSessionCsv(session: WorkoutSession): string {
  const startedIso = new Date(session.startedAt).toISOString();
  const header = toCsvRow([
    'started_at',
    'elapsed_sec',
    'spm',
    'split_500m_sec',
    'split_500m',
    'watts',
    'power_source',
    'distance_m',
    'note',
  ]);

  if (session.samples.length === 0) {
    const summaryRow = toCsvRow([
      startedIso,
      session.activeDurationSec,
      session.avgSpm,
      session.avgSplitSec,
      session.avgSplitSec !== null ? formatSplit(session.avgSplitSec) : '',
      session.avgWatts,
      'summary',
      session.totalDistanceMeters,
      session.note,
    ]);
    return `${header}\r\n${summaryRow}`;
  }

  const rows = session.samples.map((sample) =>
    toCsvRow([
      startedIso,
      sample.t,
      sample.spm,
      sample.splitSec,
      sample.splitSec !== null ? formatSplit(sample.splitSec) : '',
      sample.watts,
      sample.powerSource,
      sample.distanceM,
      session.note,
    ]),
  );

  return [header, ...rows].join('\r\n');
}

/** Serializes a list of workout sessions into a multi-session summary CSV. */
export function serializeSessionsSummaryCsv(sessions: WorkoutSession[]): string {
  const header = toCsvRow([
    'id',
    'started_at',
    'duration_sec',
    'distance_m',
    'total_strokes',
    'avg_split_500m',
    'avg_watts',
    'avg_spm',
    'note',
  ]);

  const rows = sessions.map((session) =>
    toCsvRow([
      session.id,
      new Date(session.startedAt).toISOString(),
      session.activeDurationSec,
      session.totalDistanceMeters,
      session.totalStrokes,
      session.avgSplitSec !== null ? formatSplit(session.avgSplitSec) : '',
      session.avgWatts,
      session.avgSpm,
      session.note,
    ]),
  );

  return [header, ...rows].join('\r\n');
}

/** Builds a clean UTC timestamped filename for a single workout CSV export. */
export function buildSessionCsvFilename(session: WorkoutSession): string {
  const d = new Date(session.startedAt);
  const pad = (n: number): string => String(n).padStart(2, '0');
  const datePart = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}-${pad(
    d.getUTCHours(),
  )}-${pad(d.getUTCMinutes())}`;
  return `row-${datePart}-${Math.round(session.totalDistanceMeters)}m.csv`;
}

/** Triggers a client-side CSV file download via Blob URL. */
export function downloadCsv(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
