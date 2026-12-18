import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkoutSession } from '../src/session/recorder';
import { SessionRepository } from '../src/storage/db';

function makeSession(overrides: Partial<WorkoutSession> = {}): WorkoutSession {
  const id = overrides.id ?? crypto.randomUUID();
  const startedAt = overrides.startedAt ?? 1_700_000_000_000;
  return {
    id,
    startedAt,
    endedAt: startedAt + 600_000,
    activeDurationSec: 600,
    totalDistanceMeters: 2500,
    totalStrokes: 240,
    avgSplitSec: 120,
    avgWatts: 203,
    avgSpm: 24,
    note: '',
    samples: [
      {
        t: 0,
        spm: 24,
        splitSec: 120,
        watts: 203,
        powerSource: 'native',
        distanceM: 0,
      },
      {
        t: 600,
        spm: 25,
        splitSec: 118,
        watts: 213,
        powerSource: 'native',
        distanceM: 2500,
      },
    ],
    ...overrides,
  };
}

let activeRepo: SessionRepository | null = null;

function createRepo(): SessionRepository {
  activeRepo = new SessionRepository(`test-rower-db-${crypto.randomUUID()}`);
  return activeRepo;
}

afterEach(() => {
  activeRepo?.close();
  activeRepo = null;
});

describe('SessionRepository', () => {
  it('saves and retrieves a full WorkoutSession and returns null for missing IDs', async () => {
    const repo = createRepo();
    const session = makeSession({ id: 'session-1', note: '20 min Peloton row' });

    await repo.saveSession(session);
    const loaded = await repo.getSession('session-1');
    expect(loaded).toEqual(session);

    const missing = await repo.getSession('does-not-exist');
    expect(missing).toBeNull();
  });

  it('lists sessions sorted newest-first regardless of insertion order', async () => {
    const repo = createRepo();
    const oldest = makeSession({ id: 'oldest', startedAt: 1_000 });
    const newest = makeSession({ id: 'newest', startedAt: 3_000 });
    const middle = makeSession({ id: 'middle', startedAt: 2_000 });

    await repo.saveSession(oldest);
    await repo.saveSession(newest);
    await repo.saveSession(middle);

    const list = await repo.listSessions();
    expect(list.map((s) => s.id)).toEqual(['newest', 'middle', 'oldest']);
  });

  it('updates session note in place and returns null when ID is missing', async () => {
    const repo = createRepo();
    const session = makeSession({ id: 'session-note', note: 'initial' });
    await repo.saveSession(session);

    const updated = await repo.updateSessionNote('session-note', 'felt strong');
    expect(updated).not.toBeNull();
    expect(updated?.note).toBe('felt strong');
    expect(updated?.totalDistanceMeters).toBe(2500);
    expect(updated?.samples).toEqual(session.samples);

    const reloaded = await repo.getSession('session-note');
    expect(reloaded?.note).toBe('felt strong');

    const missing = await repo.updateSessionNote('unknown', 'nope');
    expect(missing).toBeNull();
  });

  it('deletes a session without affecting others', async () => {
    const repo = createRepo();
    const s1 = makeSession({ id: 's1', startedAt: 1_000 });
    const s2 = makeSession({ id: 's2', startedAt: 2_000 });

    await repo.saveSession(s1);
    await repo.saveSession(s2);

    await repo.deleteSession('s1');
    expect(await repo.getSession('s1')).toBeNull();
    expect((await repo.listSessions()).map((s) => s.id)).toEqual(['s2']);
  });
});
