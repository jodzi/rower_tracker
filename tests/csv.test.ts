import { describe, expect, it } from 'vitest';
import type { WorkoutSession } from '../src/session/recorder';
import {
  buildSessionCsvFilename,
  escapeCsvCell,
  serializeSessionCsv,
  serializeSessionsSummaryCsv,
} from '../src/storage/csv';

function makeSession(overrides: Partial<WorkoutSession> = {}): WorkoutSession {
  return {
    id: 'session-1',
    startedAt: Date.UTC(2026, 11, 17, 12, 0, 0),
    endedAt: Date.UTC(2026, 11, 17, 12, 10, 0),
    activeDurationSec: 600,
    totalDistanceMeters: 2500,
    totalStrokes: 240,
    avgSplitSec: 120,
    avgWatts: 203,
    avgSpm: 24,
    note: 'Peloton 20m row',
    samples: [
      {
        t: 0,
        spm: 22,
        splitSec: 125,
        watts: 179,
        powerSource: 'native',
        distanceM: 0,
      },
      {
        t: 600,
        spm: 26,
        splitSec: 118,
        watts: 213,
        powerSource: 'derived',
        distanceM: 2500,
      },
    ],
    ...overrides,
  };
}

describe('escapeCsvCell', () => {
  it('passes plain values and formats null/undefined/NaN as empty strings', () => {
    expect(escapeCsvCell('steady state')).toBe('steady state');
    expect(escapeCsvCell(203)).toBe('203');
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
    expect(escapeCsvCell(Number.NaN)).toBe('');
  });

  it('neutralizes formula-injection prefixes with a leading single quote', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell('+cmd|calc')).toBe("'+cmd|calc");
    expect(escapeCsvCell('-1+1')).toBe("'-1+1");
    expect(escapeCsvCell('@SUM(1,2)')).toBe('"\'@SUM(1,2)"');
    expect(escapeCsvCell('\t=1')).toBe("'\t=1");
    expect(escapeCsvCell('\r=1')).toBe('"\'\r=1"');
  });

  it('quotes cells containing commas, double quotes, or newlines per RFC-4180', () => {
    expect(escapeCsvCell('warm up, steady')).toBe('"warm up, steady"');
    expect(escapeCsvCell('20m "HIIT" row')).toBe('"20m ""HIIT"" row"');
    expect(escapeCsvCell('line1\nline2')).toBe('"line1\nline2"');
  });
});

describe('serializeSessionCsv', () => {
  it('serializes header and 1 Hz samples with formula-escaped note', () => {
    const session = makeSession({ note: '=HYPERLINK("http://bad","click")' });
    const csv = serializeSessionCsv(session);
    const lines = csv.split('\r\n');

    expect(lines[0]).toBe(
      'started_at,elapsed_sec,spm,split_500m_sec,split_500m,watts,power_source,distance_m,note',
    );
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe(
      '2026-12-17T12:00:00.000Z,0,22,125,2:05,179,native,0,"\'=HYPERLINK(""http://bad"",""click"")"',
    );
    expect(lines[2]).toBe(
      '2026-12-17T12:00:00.000Z,600,26,118,1:58,213,derived,2500,"\'=HYPERLINK(""http://bad"",""click"")"',
    );
  });

  it('emits a single summary row when samples are empty', () => {
    const session = makeSession({ samples: [] });
    const lines = serializeSessionCsv(session).split('\r\n');

    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('2026-12-17T12:00:00.000Z,600,24,120,2:00,203,summary,2500,Peloton 20m row');
  });
});

describe('serializeSessionsSummaryCsv', () => {
  it('serializes summary rows for multiple sessions with escaping', () => {
    const s1 = makeSession({ id: 'a', note: 'good, fast "row"' });
    const s2 = makeSession({
      id: 'b',
      startedAt: Date.UTC(2026, 11, 18, 8, 30, 0),
      totalDistanceMeters: 5000,
      avgSplitSec: null,
      avgWatts: null,
      avgSpm: null,
      note: '+badformula',
    });

    const lines = serializeSessionsSummaryCsv([s1, s2]).split('\r\n');
    expect(lines[0]).toBe(
      'id,started_at,duration_sec,distance_m,total_strokes,avg_split_500m,avg_watts,avg_spm,note',
    );
    expect(lines[1]).toBe(
      'a,2026-12-17T12:00:00.000Z,600,2500,240,2:00,203,24,"good, fast ""row"""',
    );
    expect(lines[2]).toBe(
      "b,2026-12-18T08:30:00.000Z,600,5000,240,,,,'+badformula",
    );
  });
});

describe('buildSessionCsvFilename', () => {
  it('builds deterministic filename from timestamp and distance', () => {
    const session = makeSession();
    expect(buildSessionCsvFilename(session)).toBe('row-2026-12-17-12-00-2500m.csv');
  });
});
